import { useAccount } from '../account/store';
import { TEN_CONVERTER_VERSION } from './convert';

/** Whether players get TombEngine's games: the server offers them, and this build can convert them. */
export function useTenOffered(): boolean {
    return useAccount((state) => state.me?.tenGames === true) && TEN_CONVERTER_VERSION !== null;
}
