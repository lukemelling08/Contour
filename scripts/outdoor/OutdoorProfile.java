/*
 * Planetiler profile for Contour's "outdoor" vector tiles: the walker-specific data the
 * OpenMapTiles base schema leaves out.
 *
 * Layers
 *   paths            footpaths, bridleways, tracks, byways with rights-of-way status from OSM
 *                    (designation=*), council reference (prow_ref), difficulty (sac_scale),
 *                    trail_visibility, surface, name and access.
 *   routes           named walking routes from OSM route relations (route=hiking|foot|walking):
 *                    National Trails, Scotland's Great Trails, regional and local walks.
 *   access           CRoW Act 2000 open access land (Natural England + Natural Resources Wales).
 *   protected        national parks, National Landscapes (AONBs), National Scenic Areas (OSM).
 *   protected_label  one label point per protected area.
 *   rivers           waterway=river at every zoom, thinned by length: each tile keeps the
 *                    rivers at least RIVER_MIN_PX long once joined up, so the whole-UK view
 *                    shows the major rivers and shorter ones appear as you zoom in. (The
 *                    base schema only carries OSM rivers from z9.)
 *   features         bothies, huts, shelters, campsites, trig pillars, springs, drinking water,
 *                    viewpoints, waterfalls, caves, cairns, guideposts, stiles, kissing gates
 *                    (ruined, disused and private entries skipped).
 *   restricted       land not free to walk through: military land and ranges, airfields,
 *                    prisons, working quarries, areas tagged access=no.
 *
 * Run (no build tool needed — Java's single-file source launcher):
 *   java -Xmx6g -cp planetiler.jar scripts/outdoor/OutdoorProfile.java \
 *     --osm_path=united-kingdom-latest.osm.pbf --access_path=access-land.geojson \
 *     --out=uk-outdoor.pmtiles --maxzoom=14 --tmpdir=tmp
 *
 * Rights-of-way status comes from OpenStreetMap tagging. It is NOT the legal definitive map.
 */
import com.onthegomap.planetiler.FeatureCollector;
import com.onthegomap.planetiler.FeatureMerge;
import com.onthegomap.planetiler.Planetiler;
import com.onthegomap.planetiler.Profile;
import com.onthegomap.planetiler.VectorTile;
import com.onthegomap.planetiler.config.Arguments;
import com.onthegomap.planetiler.geo.GeometryException;
import com.onthegomap.planetiler.reader.SourceFeature;
import com.onthegomap.planetiler.reader.osm.OsmElement;
import com.onthegomap.planetiler.reader.osm.OsmRelationInfo;
import java.nio.file.Path;
import java.util.List;
import java.util.Locale;
import java.util.Set;

public class OutdoorProfile implements Profile {

  record Route(long id, String name, String ref, String network, String operator) implements OsmRelationInfo {}

  private static final double RIVER_MIN_PX = 3;

  private static final Set<String> PATH_HIGHWAYS =
    Set.of("footway", "path", "bridleway", "track", "steps", "cycleway", "via_ferrata");

  @Override
  public List<OsmRelationInfo> preprocessOsmRelation(OsmElement.Relation rel) {
    if (rel.hasTag("type", "route") && rel.hasTag("route", "hiking", "foot", "walking")) {
      return List.of(new Route(rel.id(), rel.getString("name"), rel.getString("ref"),
        rel.getString("network"), rel.getString("operator")));
    }
    return null;
  }

  @Override
  public void processFeature(SourceFeature sf, FeatureCollector fc) {
    if ("access".equals(sf.getSource())) {
      if (sf.canBePolygon()) {
        fc.polygon("access").setMinZoom(5)
          .setAttr("type", sf.getString("type"))
          .setAttr("nation", sf.getString("nation"))
          .setMinPixelSize(1)
          .setPixelTolerance(0.4);
      }
      return;
    }
    if (sf.canBeLine()) {
      paths(sf, fc);
      routes(sf, fc);
      rivers(sf, fc);
    }
    if (sf.canBePolygon()) {
      protectedArea(sf, fc);
      restricted(sf, fc);
    }
    features(sf, fc);
  }

  // ------------------------------------------------------------------ paths + rights of way
  static String rightOfWay(SourceFeature sf) {
    String d = sf.getString("designation");
    if (d != null) {
      for (String v : d.toLowerCase(Locale.ROOT).split(";")) {
        switch (v.trim()) {
          case "public_footpath": return "footpath";
          case "public_bridleway": return "bridleway";
          case "restricted_byway": return "restricted_byway";
          case "byway_open_to_all_traffic": case "public_byway": return "boat";
          case "core_path": return "core_path";
          case "permissive_footpath": case "permissive_bridleway": return "permissive";
          default: break;
        }
      }
    }
    if (sf.hasTag("foot", "permissive") || sf.hasTag("horse", "permissive") || sf.hasTag("access", "permissive")) {
      return "permissive";
    }
    return null;
  }

  static boolean isPrivate(SourceFeature sf) {
    boolean closed = sf.hasTag("access", "private", "no") || sf.hasTag("foot", "private", "no");
    boolean footOk = sf.hasTag("foot", "yes", "designated", "permissive");
    return closed && !footOk;
  }

  void paths(SourceFeature sf, FeatureCollector fc) {
    String hw = sf.getString("highway");
    String row = rightOfWay(sf);
    boolean pathway = hw != null && PATH_HIGHWAYS.contains(hw);
    boolean designated = row != null && !"permissive".equals(row);
    if (!pathway && !designated) return;
    if (sf.hasTag("area", "yes")) return;
    // Pavements and crossings are not walking routes.
    if ("footway".equals(hw) && row == null && sf.hasTag("footway", "sidewalk", "crossing", "traffic_island")) return;
    if (hw == null && !designated) return;

    int minzoom = designated ? 11 : "track".equals(hw) ? 12 : 12;
    fc.line("paths")
      .setMinZoom(minzoom)
      .setAttr("kind", pathway ? hw : "road")
      .setAttr("row", row)
      .setAttr("ref", sf.getString("prow_ref"))
      .setAttr("name", sf.getString("name"))
      .setAttr("sac", sf.getString("sac_scale"))
      .setAttr("vis", sf.getString("trail_visibility"))
      .setAttr("surface", sf.getString("surface"))
      .setAttr("private", isPrivate(sf) ? 1 : null)
      .setMinPixelSize(0)
      .setPixelTolerance(0.35);
  }

  // ------------------------------------------------------------------ walking routes
  void routes(SourceFeature sf, FeatureCollector fc) {
    for (var member : sf.relationInfo(Route.class)) {
      Route r = member.relation();
      if (r.name() == null && r.ref() == null) continue;
      String net = r.network() == null ? "lwn" : r.network();
      boolean national = "nwn".equals(net) || "iwn".equals(net)
        || (r.operator() != null && r.operator().toLowerCase(Locale.ROOT).contains("national trail"));
      int minzoom = national ? 5 : "rwn".equals(net) ? 8 : 11;
      fc.line("routes")
        .setMinZoom(minzoom)
        .setAttr("name", r.name())
        .setAttr("ref", r.ref())
        .setAttr("network", national ? "national" : "rwn".equals(net) ? "regional" : "local")
        .setAttr("id", r.id())
        .setPixelToleranceBelowZoom(12, 1.0)
        .setMinPixelSize(0);
    }
  }

  // ------------------------------------------------------------------ protected landscapes
  void protectedArea(SourceFeature sf, FeatureCollector fc) {
    if (!sf.hasTag("boundary", "national_park", "protected_area")) return;
    String des = lower(sf.getString("designation"));
    String title = lower(sf.getString("protection_title"));
    String kind = null;
    if (sf.hasTag("boundary", "national_park") || "national_park".equals(des) || title.contains("national park")) {
      kind = "national_park";
    } else if ("area_of_outstanding_natural_beauty".equals(des) || "national_landscape".equals(des)
      || title.contains("outstanding natural beauty") || title.contains("national landscape")) {
      kind = "national_landscape";
    } else if ("national_scenic_area".equals(des) || title.contains("national scenic area")) {
      kind = "national_scenic_area";
    }
    if (kind == null) return;
    String name = sf.getString("name");
    fc.polygon("protected").setMinZoom(4).setAttr("kind", kind).setAttr("name", name)
      .setMinPixelSize(2).setPixelToleranceBelowZoom(10, 1.0);
    if (name != null) {
      fc.pointOnSurface("protected_label").setMinZoom(6).setMaxZoom(11)
        .setAttr("kind", kind).setAttr("name", name);
    }
  }

  // ------------------------------------------------------------------ restricted areas
  /**
   * Land you cannot freely walk through: military ranges and training land (incl. danger
   * areas), airfields, prisons, quarries, and any area explicitly tagged access=no.
   * Farmland and estates tagged access=private are deliberately not included: most UK
   * land is private yet crossed by rights of way, and hatching it would mislead.
   */
  static String restrictedKind(SourceFeature sf) {
    if (sf.hasTag("building")) return null;
    if (sf.hasTag("landuse", "military") || sf.hasTag("military", "danger_area", "range", "training_area", "barracks", "airfield", "base")) return "military";
    if (sf.hasTag("aeroway", "aerodrome")) return "airfield";
    if (sf.hasTag("amenity", "prison")) return "prison";
    if (sf.hasTag("landuse", "quarry") && !sf.hasTag("disused", "yes") && !sf.hasTag("abandoned", "yes")) return "quarry";
    if (sf.hasTag("access", "no") && (sf.hasTag("landuse") || sf.hasTag("leisure") || sf.hasTag("natural") || sf.hasTag("amenity") || sf.hasTag("man_made"))) return "no_access";
    return null;
  }

  void restricted(SourceFeature sf, FeatureCollector fc) {
    String kind = restrictedKind(sf);
    if (kind == null) return;
    fc.polygon("restricted").setMinZoom(8).setAttr("kind", kind).setAttr("name", sf.getString("name"))
      .setMinPixelSize(2).setPixelToleranceBelowZoom(12, 0.6);
  }

  // ------------------------------------------------------------------ rivers
  void rivers(SourceFeature sf, FeatureCollector fc) {
    if (!sf.hasTag("waterway", "river")) return;
    var f = fc.line("rivers").setMinZoom(0).setMinPixelSize(0).setAttr("name", sf.getString("name"));
    // Below z12 culverts are kept as river so they don't break a river into pieces too
    // short to survive the length threshold.
    if (sf.hasTag("tunnel", "yes", "culvert") || sf.hasTag("location", "underground")) f.setAttrWithMinzoom("tunnel", 1, 12);
  }

  // ------------------------------------------------------------------ walker features
  static String featureKind(SourceFeature sf) {
    // Skip ruined, disused, private and seasonal-only entries: the main source of wrong flags.
    if (sf.hasTag("ruins", "yes") || sf.hasTag("disused", "yes") || sf.hasTag("abandoned", "yes")
      || sf.hasTag("historic", "ruins") || sf.hasTag("access", "private", "no")) return null;
    if (sf.hasTag("tourism", "wilderness_hut")) return "bothy";
    if (sf.hasTag("tourism", "alpine_hut")) return "hut";
    // Only real walkers' shelters: not bus stops, picnic gazebos or field shelters for animals.
    if (sf.hasTag("amenity", "shelter") && sf.hasTag("shelter_type", "weather_shelter", "basic_hut", "rock_shelter", "lean_to")) return "shelter";
    // Campsites that take tents (caravan-only parks are left out).
    if (sf.hasTag("tourism", "camp_site") && !sf.hasTag("tents", "no") && !sf.hasTag("camp_site", "caravan")) return "campsite";
    if (sf.hasTag("man_made", "survey_point") && sf.hasTag("survey_point:structure", "pillar")) return "trig";
    if (sf.hasTag("natural", "spring") && !sf.hasTag("drinking_water", "no")) return "spring";
    if (sf.hasTag("amenity", "drinking_water")) return "water";
    // Viewpoints only when named: unnamed ones are mostly lay-bys and benches.
    if (sf.hasTag("tourism", "viewpoint") && sf.hasTag("name")) return "viewpoint";
    if (sf.isPoint() && (sf.hasTag("natural", "waterfall") || sf.hasTag("waterway", "waterfall"))) return "waterfall";
    if (sf.hasTag("natural", "cave_entrance")) return "cave";
    if (sf.hasTag("man_made", "cairn") || sf.hasTag("natural", "cairn")) return "cairn";
    if (sf.hasTag("information", "guidepost")) return "guidepost";
    if (sf.hasTag("barrier", "stile")) return "stile";
    if (sf.hasTag("barrier", "kissing_gate")) return "gate";
    return null;
  }

  static int featureMinZoom(String kind) {
    // Drawn as flag badges (eye button): places to stay from z8, landmarks and water from z11,
    // the many small things (stiles, gates, cairns, signposts) from z13.
    return switch (kind) {
      case "bothy", "hut", "shelter", "campsite" -> 8;
      case "trig", "viewpoint", "waterfall", "cave", "spring", "water" -> 11;
      default -> 13;
    };
  }

  void features(SourceFeature sf, FeatureCollector fc) {
    String kind = featureKind(sf);
    if (kind == null) return;
    FeatureCollector.Feature f;
    if (sf.isPoint()) f = fc.point("features");
    else if (sf.canBePolygon()) f = fc.pointOnSurface("features");
    else return;
    f.setMinZoom(featureMinZoom(kind)).setAttr("kind", kind).setAttr("name", sf.getString("name"))
      .setAttr("ele", parseEle(sf.getString("ele")));
  }

  static Integer parseEle(String s) {
    if (s == null) return null;
    try {
      return (int) Math.round(Double.parseDouble(s.replaceAll("[^0-9.\\-]", "")));
    } catch (NumberFormatException e) {
      return null;
    }
  }

  static String lower(String s) {
    return s == null ? "" : s.toLowerCase(Locale.ROOT);
  }

  // ------------------------------------------------------------------ tile post-processing
  @Override
  public List<VectorTile.Feature> postProcessLayerFeatures(String layer, int zoom, List<VectorTile.Feature> items)
    throws GeometryException {
    return switch (layer) {
      case "paths", "routes" -> FeatureMerge.mergeLineStrings(items, zoom < 14 ? 0.5 : 0, 0.1, 4);
      // Joined-up rivers shorter than RIVER_MIN_PX are dropped below z12: ~3 px is ~15-20 km
      // at the whole-UK view, ~1 km at z8, so detail grows as you zoom in.
      case "rivers" -> FeatureMerge.mergeLineStrings(items, zoom < 12 ? RIVER_MIN_PX : 0, zoom < 14 ? 0.2 : 0, 4);
      case "access", "protected", "restricted" -> zoom < 13 ? FeatureMerge.mergeOverlappingPolygons(items, 1) : items;
      default -> items;
    };
  }

  @Override
  public String name() {
    return "Contour UK outdoor";
  }

  @Override
  public String description() {
    return "Rights of way, walking routes, access land, rivers and walker features for the UK";
  }

  @Override
  public String attribution() {
    return "© OpenStreetMap contributors · © Natural England · © Natural Resources Wales";
  }

  public static void main(String[] argv) throws Exception {
    Arguments args = Arguments.fromArgsOrConfigFile(argv);
    Path osm = Path.of(args.getString("osm_path", "UK OSM extract", "map-data/sources/united-kingdom-latest.osm.pbf"));
    Path access = Path.of(args.getString("access_path", "access land GeoJSON", "map-data/sources/access/access-land.geojson"));
    Path out = Path.of(args.getString("out", "output archive", "map-data/uk-outdoor.pmtiles"));
    Planetiler.create(args)
      .setProfile(new OutdoorProfile())
      .addOsmSource("osm", osm)
      .addGeoJsonSource("access", access)
      .overwriteOutput(out)
      .run();
  }
}
