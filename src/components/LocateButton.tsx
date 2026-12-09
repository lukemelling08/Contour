import type { GeoStatus } from '../geo/useGeolocation';
import { LocateIcon } from './icons';

interface Props {
  status: GeoStatus;
  following: boolean;
  disabled: boolean;
  onPress: () => void;
}

/** Bottom-right "my location" button. Filled arrow = following your position. */
export function LocateButton({ status, following, disabled, onPress }: Props) {
  const label =
    status === 'locating' ? 'Finding your location…' : following ? 'Following your location' : 'Show my location';
  return (
    <button
      type="button"
      className={`fab locate locate--${status} ${following ? 'is-following' : ''}`}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onPress}
    >
      <LocateIcon filled={following} width={22} height={22} />
    </button>
  );
}
