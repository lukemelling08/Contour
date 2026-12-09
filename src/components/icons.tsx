import type { SVGProps } from 'react';

const Svg = ({ children, ...p }: SVGProps<SVGSVGElement>) => (
  <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" {...p}>
    {children}
  </svg>
);

export const SearchIcon = (p: SVGProps<SVGSVGElement>) => (
  <Svg {...p}><circle cx="11" cy="11" r="6.5" /><path d="m20 20-4.2-4.2" /></Svg>
);
export const CloseIcon = (p: SVGProps<SVGSVGElement>) => (
  <Svg {...p}><path d="M6 6l12 12M18 6 6 18" /></Svg>
);
export const PlusIcon = (p: SVGProps<SVGSVGElement>) => (
  <Svg {...p}><path d="M12 5v14M5 12h14" /></Svg>
);
export const MinusIcon = (p: SVGProps<SVGSVGElement>) => (
  <Svg {...p}><path d="M5 12h14" /></Svg>
);
export const LocateIcon = ({ filled, ...p }: SVGProps<SVGSVGElement> & { filled?: boolean }) => (
  <Svg {...p}>
    <path d="M20.5 3.5 3.8 10.4a.6.6 0 0 0 .05 1.12l6.6 2.03 2.03 6.6a.6.6 0 0 0 1.12.05L20.5 3.5z" fill={filled ? 'currentColor' : 'none'} />
  </Svg>
);
export const CompassIcon = (p: SVGProps<SVGSVGElement>) => (
  <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" {...p}>
    <path d="M12 2.5 15.5 12h-7z" fill="#ea4335" />
    <path d="M12 21.5 8.5 12h7z" fill="#9aa0a6" />
  </svg>
);
export const MapIcon = (p: SVGProps<SVGSVGElement>) => (
  <Svg {...p}><path d="M9 4 3.5 6v14L9 18l6 2 5.5-2V4L15 6 9 4zM9 4v14M15 6v14" /></Svg>
);
export const RouteIcon = (p: SVGProps<SVGSVGElement>) => (
  <Svg {...p}><circle cx="6" cy="18" r="2.2" /><circle cx="18" cy="6" r="2.2" /><path d="M8.2 18H15a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h6.8" /></Svg>
);
export const BookmarkIcon = (p: SVGProps<SVGSVGElement>) => (
  <Svg {...p}><path d="M6.5 3.5h11v17L12 16.5l-5.5 4z" /></Svg>
);
export const FlagIcon = (p: SVGProps<SVGSVGElement>) => (
  <Svg {...p}><path d="M5.5 21V4M5.5 4.5h11l-2.2 4 2.2 4h-11" /></Svg>
);
export const PersonIcon = (p: SVGProps<SVGSVGElement>) => (
  <Svg {...p}><circle cx="12" cy="8" r="3.8" /><path d="M4.5 20.5c1.2-3.8 4-5.5 7.5-5.5s6.3 1.7 7.5 5.5" /></Svg>
);
export const CloudOffIcon = (p: SVGProps<SVGSVGElement>) => (
  <Svg {...p}><path d="M3 3l18 18M8.5 7.6A6 6 0 0 1 17.6 11 4 4 0 0 1 20 18M17 19H7a4.5 4.5 0 0 1-1.4-8.8" /></Svg>
);
export const PinIcon = (p: SVGProps<SVGSVGElement>) => (
  <Svg {...p}><path d="M12 21s-6.5-6.1-6.5-11a6.5 6.5 0 1 1 13 0c0 4.9-6.5 11-6.5 11z" /><circle cx="12" cy="10" r="2.3" /></Svg>
);
export const MountainIcon = (p: SVGProps<SVGSVGElement>) => (
  <Svg {...p}><path d="M3 19.5 9.5 8l3.5 6 2-3 6 8.5z" /></Svg>
);
export const DownloadIcon = (p: SVGProps<SVGSVGElement>) => (
  <Svg {...p}><path d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M4.5 19.5h15" /></Svg>
);
export const LayersIcon = (p: SVGProps<SVGSVGElement>) => (
  <Svg {...p}><path d="m12 3.5 9 4.8-9 4.8-9-4.8z" /><path d="m3 12.4 9 4.8 9-4.8" /><path d="m3 16.4 9 4.8 9-4.8" /></Svg>
);
export const EyeIcon = ({ off, ...p }: SVGProps<SVGSVGElement> & { off?: boolean }) => (
  <Svg {...p}>
    <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />
    <circle cx="12" cy="12" r="3" />
    {off && <path d="M4 4l16 16" />}
  </Svg>
);
