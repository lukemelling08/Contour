import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Map as MlMap } from 'maplibre-gl';
import { MAX_BOUNDS } from './config';
import { useGeolocation } from './geo/useGeolocation';
import { MapView } from './map/MapView';
import { localData, onlineData, type DataSource } from './map/dataSource';
import type { ArchiveManifest } from './offline/types';
import { hotspots, setHighlight, setUserLocation, type Hotspot } from './map/overlays';
import { useWifi } from './offline/useWifi';
import { findPhoto, openOfflinePhotos, type Photo } from './map/photos';
import { notifyArchiveChanged } from './offline/serviceWorker';
import { useConnectivity } from './offline/useConnectivity';
import { useMapArchive } from './offline/useMapArchive';
import type { Place } from './search/placeIndex';
import { BottomNav, type Tab } from './components/BottomNav';
import { PlanPanel, RecordPanel, RouteViewPanel } from './components/RoutesPanel';
import { RouteListPage } from './components/RouteListPage';
import { DownloadIcon, PlusIcon } from './components/icons';
import { bounds, formatDistance, lineLength, ascent as climbOf, type LngLat } from './routes/geo';
import { heightsAlong } from './routes/profile';
import { drawRoutes, type RouteDrawing } from './routes/routeLayers';
import { RouteTiles } from './routes/router';
import { defaultName, pieces, routes, useSavedRoutes } from './routes/store';
import { usePlanner } from './routes/usePlanner';
import { useRouteDrag, withPreview } from './routes/useRouteDrag';
import { recordingStats, useRecorder } from './routes/useRecorder';
import { mapPadding } from './map/padding';
import { LocateButton } from './components/LocateButton';
import { EyeIcon } from './components/icons';
import { MapControls } from './components/MapControls';
import { SearchBar } from './components/SearchBar';
import { Toast, type ToastMessage } from './components/Toast';
import { MapPopup } from './components/MapPopup';
import { Splash } from './components/Splash';
import { RegionPicker } from './components/RegionPicker';
import { featuresAt } from './map/featureInfo';
import { ROW_COLOR } from './map/outdoorStyle';
import { useNearby } from './map/useNearby';
import type { Terrain } from './map/terrain';

const MapDataBar = lazy(() => import('./components/MapDataBar'));

interface TapInfo {
  lng: number;
  lat: number;
  title: string;
  subtitle: string;
  color?: string;
  /** 'loading' while looking it up online; null when there is none */
  photo: Photo | null | 'loading';
}

const rowColor = (row: string | undefined) => (row ? ROW_COLOR[row as keyof typeof ROW_COLOR] : undefined);

const [[minLng, minLat], [maxLng, maxLat]] = MAX_BOUNDS as [[number, number], [number, number]];
const insideCoverage = (lng: number, lat: number) => lng >= minLng && lng <= maxLng && lat >= minLat && lat <= maxLat;

export default function App() {
  const online = useConnectivity();
  const wifi = useWifi(online);
  const archive = useMapArchive(online);
  const geo = useGeolocation();
  const [map, setMap] = useState<MlMap | null>(null);
  const [tap, setTap] = useState<TapInfo | null>(null);
  const [updateDismissed, setUpdateDismissed] = useState(false);
  /** Flag badges for bothies, springs, stiles…: off until the eye button is pressed. */
  const [badges, setBadges] = useState(false);
  /** The highlight whose full description is open. */
  const [spot, setSpot] = useState<Hotspot | null>(null);
  // Location starts by itself and the map follows it until the user pans away.
  const [following, setFollowing] = useState(true);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [tab, setTab] = useState<Tab>('explore');
  const [terrain, setTerrain] = useState<Terrain | null>(null);
  /** Routes tab: the list page, planning (a new route, or editing one), or one on the map. */
  const [routesView, setRoutesView] = useState<{ v: 'list' } | { v: 'plan'; id?: string } | { v: 'view'; id: string }>({ v: 'list' });
  /** Completed tab: the list page, a walk on the map, or the recording screen. */
  const [doneView, setDoneView] = useState<{ v: 'list' } | { v: 'view'; id: string } | { v: 'record' }>({ v: 'list' });
  const [planName, setPlanName] = useState('');
  const recorder = useRecorder(geo.position);
  const all = useSavedRoutes();
  const toastId = useRef(0);
  /** True while a full page (Routes / Completed list) covers the map. */
  const onPageRef = useRef(false);

  const installed = archive.status.kind === 'ready' ? archive.status.installed : null;
  /** Online mode: the map read from the server, nothing downloaded (chosen on the opening screen). */
  const [onlineManifest, setOnlineManifest] = useState<ArchiveManifest | null>(null);
  const data = useMemo(() => (installed ? localData(installed) : onlineManifest ? onlineData(onlineManifest) : null), [installed, onlineManifest]);
  const needsData = archive.status.kind !== 'ready' && archive.status.kind !== 'checking';

  /** The download screen, reopened from the You tab. */
  const [downloadOpen, setDownloadOpen] = useState(false);

  // The opening screen stays until the map has drawn once (or 8 s, in case it never does).
  const [mapDrawn, setMapDrawn] = useState(false);
  useEffect(() => {
    if (!map) return;
    const done = () => setMapDrawn(true);
    map.once('idle', done);
    const t = setTimeout(done, 8000);
    return () => {
      map.off('idle', done);
      clearTimeout(t);
    };
  }, [map]);

  const say = useCallback((text: string, tone: ToastMessage['tone'] = 'info') => setToast({ id: ++toastId.current, text, tone }), []);

  // Offline photos shipped with the map, for tap popups.
  useEffect(() => openOfflinePhotos(installed), [installed]);

  // The service worker caches its handle to the archive file: refresh it when the install changes.
  useEffect(() => notifyArchiveChanged(), [installed?.version]);

  // ---------------------------------------------------------------- location
  useEffect(() => {
    if (geo.error) say(geo.error.message, 'error');
  }, [geo.error, say]);

  const { start: startGeo } = geo;
  useEffect(() => startGeo(), [startGeo]);

  /** The opening screen also waits for the first fix to be centred on (or given up on). */
  const [located, setLocated] = useState(false);
  useEffect(() => {
    if (located || !mapDrawn) return;
    if (geo.status === 'error' || geo.status === 'idle') return setLocated(true);
    const t = setTimeout(() => setLocated(true), 4000);
    return () => clearTimeout(t);
  }, [mapDrawn, geo.status, located]);

  const locatedRef = useRef(located);
  locatedRef.current = located;

  // A download started from the You tab closes the download screen once it has installed.
  const hadJob = useRef(false);
  useEffect(() => {
    if (archive.job) hadJob.current = true;
    else if (hadJob.current && archive.status.kind === 'ready') {
      hadJob.current = false;
      setDownloadOpen(false);
    }
  }, [archive.job, archive.status.kind]);

  const followingRef = useRef(following);
  followingRef.current = following;
  const centredOnce = useRef(false);

  useEffect(() => {
    if (!map || onPageRef.current) return; // hidden under a page: nothing to draw
    setUserLocation(map, geo.position ? { ...geo.position, stale: false } : null);
    if (!geo.position || !followingRef.current) return;
    const { lng, lat } = geo.position;
    if (!insideCoverage(lng, lat)) {
      setFollowing(false);
      say('You are outside the area covered by the UK map.');
      return;
    }
    if (!centredOnce.current) {
      centredOnce.current = true;
      if (!locatedRef.current) {
        // Behind the opening screen: jump straight there, then reveal once it has drawn.
        map.jumpTo({ center: [lng, lat], zoom: Math.max(map.getZoom(), 15) });
        map.once('idle', () => setLocated(true));
      } else map.flyTo({ center: [lng, lat], zoom: Math.max(map.getZoom(), 15), duration: 900, essential: true });
    } else if (!map.isMoving() && !onPageRef.current) {
      // Short linear glide: keeps up with walking without lagging behind the dot.
      map.easeTo({ center: [lng, lat], duration: 250, easing: (t) => t });
    }
  }, [map, geo.position, say]);

  // Panning by hand stops following (like Google/Apple Maps).
  useEffect(() => {
    if (!map) return;
    const stop = (e: { originalEvent?: unknown }) => e.originalEvent && setFollowing(false);
    map.on('dragstart', stop);
    return () => void map.off('dragstart', stop);
  }, [map]);

  const onLocate = () => {
    if (geo.status === 'idle' || geo.status === 'error') {
      centredOnce.current = false;
      setFollowing(true);
      geo.start();
      return;
    }
    setFollowing(true);
    if (geo.position && map) {
      if (!insideCoverage(geo.position.lng, geo.position.lat)) return say('You are outside the area covered by the UK map.');
      map.flyTo({ center: [geo.position.lng, geo.position.lat], zoom: Math.max(map.getZoom(), 15), duration: 800, essential: true });
    }
  };

  // ---------------------------------------------------------------- search
  const onSelectPlace = (p: Place, zoom: number) => {
    if (!map) return;
    setFollowing(false);
    setHighlight(map, [p.lng, p.lat]);
    map.flyTo({ center: [p.lng, p.lat], zoom, duration: 1400, essential: true });
  };

  const onMapReady = useCallback((m: MlMap, info: { sourceMode: DataSource['via']; terrain: Terrain | null }) => {
    setMap(m);
    setTerrain(info.terrain);
  }, []);

  // ---------------------------------------------------------------- routes
  const tiles = useMemo(() => (data ? new RouteTiles(data) : null), [data]);
  const planner = usePlanner(tiles, terrain);
  const planned = useMemo(() => all.filter((r) => r.kind === 'planned'), [all]);
  const completed = useMemo(() => all.filter((r) => r.kind === 'recorded'), [all]);
  const { rec } = recorder;
  const walking = rec?.follow ? (all.find((r) => r.id === rec.follow) ?? null) : null;

  const planning = tab === 'routes' && routesView.v === 'plan';
  const shown =
    tab === 'routes' && routesView.v === 'view' ? (all.find((r) => r.id === routesView.id) ?? null)
    : tab === 'completed' && doneView.v === 'view' ? (all.find((r) => r.id === doneView.id) ?? null)
    : null;
  /** A list page covers the map. */
  const onPage = (tab === 'routes' && routesView.v === 'list') || (tab === 'completed' && doneView.v === 'list') || tab === 'you';
  onPageRef.current = onPage;
  // The map is hidden (not drawn) under a page; back on the map, catch up with where you are.
  const wasOnPage = useRef(false);
  useEffect(() => {
    const returning = wasOnPage.current && !onPage;
    wasOnPage.current = onPage;
    if (!map || !returning) return;
    map.resize();
    if (geo.position) setUserLocation(map, { ...geo.position, stale: false });
    if (followingRef.current && geo.position && centredOnce.current) map.jumpTo({ center: [geo.position.lng, geo.position.lat] });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, onPage]);

  // While planning, the map stays where you put it (it would jump about under your taps).
  useEffect(() => {
    if (planning) setFollowing(false);
  }, [planning]);
  const planningRef = useRef(planning);
  planningRef.current = planning;
  const tapPoint = useRef(planner.tap);
  tapPoint.current = planner.tap;
  const preview = useRouteDrag(map, planning, planner);

  // What is drawn: the plan while planning, the route or walk being looked at, and the walk
  // being recorded (with the route it follows) everywhere.
  useEffect(() => {
    if (!map) return;
    const d: RouteDrawing = { track: rec?.segments };
    if (planning) {
      const { stops, legs } = withPreview(planner.waypoints, planner.legs, preview);
      d.legs = legs;
      d.waypoints = stops;
      d.editable = true;
    } else {
      const r = shown?.kind === 'planned' ? shown : walking;
      if (r) {
        d.legs = [{ line: r.line, snapped: true }];
        d.waypoints = r.waypoints ?? [r.line[0], r.line[r.line.length - 1]];
      }
      if (shown?.kind === 'recorded') d.track = [...pieces(shown), ...(rec?.segments ?? [])];
    }
    drawRoutes(map, d);
  }, [map, planning, planner.waypoints, planner.legs, preview, shown, walking, rec?.segments]);

  // Opening a route or walk shows all of it, above its panel.
  const fitRoute = useCallback(
    (line: LngLat[]) => {
      if (!map || line.length < 2) return;
      setFollowing(false);
      // Wait a frame for the panel to take its size.
      requestAnimationFrame(() => {
        const pad = mapPadding();
        const panel = document.querySelector('.panel')?.getBoundingClientRect();
        const bottom = panel ? window.innerHeight - panel.top + 16 : (pad.bottom ?? 0) + 260;
        map.fitBounds(bounds(line), { padding: { ...pad, right: Math.max(pad.right ?? 0, 76), bottom }, maxZoom: 15, duration: 900 });
      });
    },
    [map],
  );
  useEffect(() => {
    if (shown) fitRoute(shown.line);
    // (only when a different one is opened)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown?.id, fitRoute]);
  // Once a newly planned route is found, show it whole.
  const fittedPlan = useRef('');
  useEffect(() => {
    if (!planning || !planner.ready) return;
    const k = `${planner.waypoints[0]}|${planner.waypoints[planner.waypoints.length - 1]}`;
    if (planner.waypoints.length === 2 && fittedPlan.current !== k) {
      fittedPlan.current = k;
      fitRoute(planner.line);
    }
  }, [planning, planner.ready, planner.line, planner.waypoints, fitRoute]);

  const newRoute = () => {
    planner.reset();
    setPlanName(defaultName('planned'));
    fittedPlan.current = '';
    setRoutesView({ v: 'plan' });
  };
  const editRoute = (r: (typeof all)[number]) => {
    planner.reset(r.waypoints ?? [r.line[0], r.line[r.line.length - 1]]);
    setPlanName(r.name);
    fittedPlan.current = `${r.waypoints?.[0]}|${r.waypoints?.[r.waypoints.length - 1]}`;
    setRoutesView({ v: 'plan', id: r.id });
  };
  const onSavePlan = () => {
    const name = planName.trim() || defaultName('planned');
    const content = { name, line: planner.line, waypoints: planner.waypoints, distance: planner.distance, ascent: planner.ascent, profile: planner.heights };
    const editing = routesView.v === 'plan' ? routesView.id : undefined;
    const ok = editing ? routes.update(editing, content) : !!routes.add({ ...content, kind: 'planned' });
    if (!ok) return say('This device is out of storage space, so the route could not be saved.', 'error');
    planner.reset();
    setRoutesView({ v: 'list' });
    say(`Saved "${name}".`);
  };
  const startFromHere = () => {
    if (geo.position) void planner.tap([geo.position.lng, geo.position.lat]);
  };

  const startRecording = (follow?: string) => {
    if (geo.status === 'idle' || geo.status === 'error') geo.start();
    centredOnce.current = true;
    setFollowing(true);
    if (geo.position && map) map.flyTo({ center: [geo.position.lng, geo.position.lat], zoom: Math.max(map.getZoom(), 15), duration: 800 });
    recorder.start(follow);
  };
  const walkRoute = (r: (typeof all)[number]) => {
    if (rec) return say('Finish the walk you are recording first.');
    setTab('completed');
    setDoneView({ v: 'record' });
    startRecording(r.id);
  };

  const onFinishRecording = async () => {
    const followed = walking;
    const r = recorder.finish();
    if (!r) return;
    const segs = r.segments.filter((s) => s.length > 1);
    const line: LngLat[] = segs.flat();
    const distance = segs.reduce((d, s) => d + lineLength(s), 0);
    setDoneView({ v: 'list' });
    if (distance < 20) return say('That walk was too short to save.');
    const gaps: number[] = [];
    let at = 0;
    for (const s of segs.slice(0, -1)) gaps.push((at += s.length));
    // Heights from the terrain model: phone GPS heights are too rough for the climb.
    const heights = (await Promise.all(segs.map((s) => heightsAlong(terrain, s, Math.max(20, Math.round((160 * lineLength(s)) / distance)))))).flat();
    const name = followed ? followed.name : defaultName('recorded');
    const saved = routes.add({ name, kind: 'recorded', line, gaps, distance, ascent: climbOf(heights), duration: r.banked, profile: heights });
    if (!saved) return say('This device is out of storage space, so the walk could not be saved.', 'error');
    say(`Saved "${saved.name}" to Completed.`);
  };

  const onTab = (t: Tab) => {
    // Tapping the tab you are on goes back to its list.
    if (t === tab) {
      if (t === 'routes') setRoutesView({ v: 'list' });
      if (t === 'completed') setDoneView({ v: 'list' });
    }
    setTab(t);
    setTap(null);
    setSpot(null);
  };

  useEffect(() => {
    if (map?.getLayer('feature-flags')) map.setLayoutProperty('feature-flags', 'visibility', badges ? 'visible' : 'none');
    // Highlights load their photos from Wikipedia, so they only appear on Wi-Fi.
    if (map?.getLayer('hotspots')) map.setLayoutProperty('hotspots', 'visibility', badges && wifi ? 'visible' : 'none');
    if (!(badges && wifi)) setSpot(null);
  }, [map, badges, wifi]);

  // ---------------------------------------------------------------- tap for details
  // The small "what's this, how far" popups while panning only come with the eye on.
  const nearby = useNearby(map, data, geo.position, !badges || !!tap || !!spot || tab !== 'explore');
  const nearbyItem = badges ? nearby.item : null;
  const { dismiss: dismissNearby } = nearby;
  useEffect(() => {
    if (!badges) dismissNearby();
  }, [badges, dismissNearby]);
  const popupOpen = useRef(false);
  popupOpen.current = !!tap || !!spot || !!nearbyItem;
  const closeNearby = nearby.dismiss;

  useEffect(() => {
    if (!map) return;
    const onClick = (e: { point: { x: number; y: number }; lngLat: { lng: number; lat: number } }) => {
      // Planning a route: the first two taps set the start and finish.
      if (planningRef.current) return void tapPoint.current([e.lngLat.lng, e.lngLat.lat]);
      // With a popup up, a tap only closes it; a second tap opens a new one.
      if (popupOpen.current) {
        setTap(null);
        setSpot(null);
        closeNearby();
        return;
      }
      if (map.getLayer('hotspots') && map.getLayoutProperty('hotspots', 'visibility') === 'visible') {
        const r = 22;
        const [hit] = map.queryRenderedFeatures([[e.point.x - r, e.point.y - r], [e.point.x + r, e.point.y + r]], { layers: ['hotspots'] });
        if (hit) return setSpot(hotspots[Number(hit.properties.i)]);
      }
      const [first] = featuresAt(map, e.point, rowColor);
      if (!first) return;
      const [lng, lat] = first.at ?? [e.lngLat.lng, e.lngLat.lat];
      // Photo: from the offline pack straight away, else looked up online; "No image" if none.
      setTap({ lng, lat, title: first.title, subtitle: first.subtitle, color: first.color, photo: 'loading' });
      void findPhoto(lat, lng, first.name, navigator.onLine).then((photo) => setTap((t) => (t && t.lng === lng && t.lat === lat ? { ...t, photo } : t)));
    };
    map.on('click', onClick);
    return () => void map.off('click', onClick);
  }, [map, closeNearby]);

  const onDataError = useCallback(() => {
    say('The UK map could not be read from this device.', 'error');
    void archive.refresh();
  }, [archive, say]);

  return (
    <div className={`app ${onPage ? 'is-page' : ''}`} data-map={archive.job && archive.job.phase !== 'verifying' ? 'installing' : archive.status.kind}>
      {data ? (
        <MapView key={data.key} data={data} onReady={onMapReady} onDataError={onDataError} />
      ) : (
        <div className="map map--empty" aria-hidden="true" />
      )}

      <header className="top">
        <SearchBar data={data} onSelect={onSelectPlace} onClear={() => map && setHighlight(map, null)} />
      </header>

      {data && (
        <div className="side">
          <MapControls map={map} />
          <button
            type="button"
            className={`fab fab--small badges-toggle ${badges ? 'is-on' : ''}`}
            aria-label={badges ? 'Hide badges and highlights' : 'Show badges (bothies, springs, stiles…) and highlights'}
            aria-pressed={badges}
            disabled={!map}
            onClick={() => setBadges((b) => !b)}
          >
            <EyeIcon off={!badges} />
          </button>
          <LocateButton status={geo.status} following={following && geo.status === 'tracking'} disabled={!map} onPress={onLocate} />
        </div>
      )}

      {map && tap && !spot && (
        <MapPopup key={`${tap.lng},${tap.lat}`} map={map} lng={tap.lng} lat={tap.lat} size="tap-photo" duration={tap.photo ? 9000 : 5000} onDone={() => setTap(null)}>
          {tap.photo === 'loading' ? (
            <div className="popup__image popup__image--small popup__noimage is-loading" aria-hidden="true" />
          ) : tap.photo ? (
            <img className="popup__image popup__image--small" src={tap.photo.src} alt="" />
          ) : (
            <div className="popup__image popup__noimage">No image</div>
          )}
          <strong className="popup__title">
            {tap.color && <span className="popup__swatch" style={{ background: tap.color }} aria-hidden="true" />}
            {tap.title}
          </strong>
          {tap.subtitle && <span className="popup__sub">{tap.subtitle}</span>}
          {tap.photo && tap.photo !== 'loading' && (
            <a className="popup__credit" href={tap.photo.credit} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
              {tap.photo.by ? `Photo: ${tap.photo.by} · ${tap.photo.licence}` : 'Photo: Wikimedia Commons'}
            </a>
          )}
        </MapPopup>
      )}
      {map && spot && (
        <MapPopup key={spot.name} map={map} lng={spot.lng} lat={spot.lat} size="spot" duration={20000} onDone={() => setSpot(null)}>
          {spot.image && <img className="popup__image" src={spot.image} alt="" loading="lazy" />}
          <strong className="popup__title">{spot.name}</strong>
          {spot.summary && <span className="popup__sub">{spot.summary}</span>}
          <p className="popup__text">{spot.text}</p>
          <span className="popup__credit">
            Text:{' '}
            <a href={spot.page} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>Wikipedia</a> (CC BY-SA)
            {spot.imageCredit && (
              <>
                {' · '}
                <a href={spot.imageCredit} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>Photo &amp; licence</a>
              </>
            )}
          </span>
        </MapPopup>
      )}
      {map && !tap && !spot && nearbyItem && (
        <MapPopup key={nearbyItem.key} map={map} lng={nearbyItem.lng} lat={nearbyItem.lat} size="nearby" duration={3000} onDone={nearby.dismiss}>
          <span className="popup__title">{nearbyItem.what}</span>
          {nearbyItem.distance && <span className="popup__sub"> · {nearbyItem.distance}</span>}
        </MapPopup>
      )}
      <Toast toast={toast} onDismiss={() => setToast(null)} />
      {map && planning && (
        <PlanPanel
          planner={planner}
          name={planName}
          onName={setPlanName}
          onBack={() => setRoutesView({ v: 'list' })}
          onSave={onSavePlan}
          onUseLocation={startFromHere}
          canUseLocation={!!geo.position}
        />
      )}
      {map && shown && (
        <RouteViewPanel
          route={shown}
          back={shown.kind === 'planned' ? 'Routes' : 'Completed'}
          onBack={() => (shown.kind === 'planned' ? setRoutesView({ v: 'list' }) : setDoneView({ v: 'list' }))}
          onEdit={shown.kind === 'planned' ? () => editRoute(shown) : undefined}
          onWalk={shown.kind === 'planned' ? () => walkRoute(shown) : undefined}
        />
      )}
      {map && tab === 'completed' && doneView.v === 'record' && (
        <RecordPanel
          rec={rec}
          following={walking}
          onBack={() => setDoneView({ v: 'list' })}
          onStart={() => startRecording()}
          onPause={recorder.pause}
          onResume={recorder.resume}
          onFinish={() => void onFinishRecording()}
          locating={!geo.position}
        />
      )}
      {tab === 'routes' && routesView.v === 'list' && (
        <RouteListPage
          title="Routes"
          list={planned}
          empty="No routes yet. Tap New route, then choose a start and a finish on the map."
          onOpen={(r) => setRoutesView({ v: 'view', id: r.id })}
          action={
            <button type="button" className="btn btn--primary btn--big" disabled={!map} onClick={newRoute}>
              <PlusIcon width={20} height={20} /> New route
            </button>
          }
        />
      )}
      {tab === 'completed' && doneView.v === 'list' && (
        <RouteListPage
          title="Completed"
          list={completed}
          empty="Walks you record appear here. Start one with Record a walk, or open a route and tap Walk it."
          onOpen={(r) => setDoneView({ v: 'view', id: r.id })}
          action={
            <button type="button" className="btn btn--big btn--record" disabled={!map} onClick={() => setDoneView({ v: 'record' })}>
              <span className="dot" aria-hidden="true" />
              {rec ? `${rec.status === 'recording' ? 'Recording' : 'Paused'} · ${formatDistance(recordingStats(rec).distance)} · open` : 'Record a walk'}
            </button>
          }
        />
      )}
      {tab === 'you' && (
        <section className="page" aria-label="You">
          <h1 className="page__title">You</h1>
          <div className="page__action">
            <button type="button" className="btn btn--primary btn--big" onClick={() => setDownloadOpen(true)}>
              <DownloadIcon width={20} height={20} /> Download
            </button>
          </div>
        </section>
      )}
      {rec && !(tab === 'completed' && doneView.v === 'record') && !onPage && (
        <button type="button" className="rec-chip" onClick={() => { setTab('completed'); setDoneView({ v: 'record' }); }}>
          <span className="dot" aria-hidden="true" /> {rec.status === 'recording' ? 'Recording' : 'Paused'} · {formatDistance(recordingStats(rec).distance)}
        </button>
      )}
      <BottomNav active={tab} onSelect={onTab} onUnavailable={(label) => say(`${label} is coming in a later version.`)} />

      {/* Opening screen; when the map is missing or incomplete, the download is offered on it. */}
      <Splash done={(!needsData || !!onlineManifest) && mapDrawn && located && !downloadOpen}>
        {((needsData && !onlineManifest) || downloadOpen) && (
          <RegionPicker
            archive={archive}
            online={online}
            onOnlineMode={(m) => {
              setOnlineManifest(m);
              setDownloadOpen(false);
            }}
            onClose={downloadOpen ? () => setDownloadOpen(false) : undefined}
          />
        )}
      </Splash>

      {!needsData && mapDrawn && !downloadOpen && (archive.update || archive.job) && !updateDismissed && (
        <div className="dlbar-layer">
          <Suspense fallback={null}>
            {/* A newer map is published: offered over the map, and can be put off. */}
            <MapDataBar archive={archive} online={online} onDismiss={() => setUpdateDismissed(true)} />
          </Suspense>
        </div>
      )}

    </div>
  );
}
