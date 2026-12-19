import { arrangeInventory, spendWeaponAmmo } from "@dnd/engine";
import { personalBag, requestWeaponAmmo, useNet } from "../net";
import { useActive, useUpdate } from "../store";

export function useWeaponAmmo() {
  const { c, campaignSheet } = useActive();
  const update = useUpdate();
  return async (weaponId: string, count: number): Promise<number[] | string> => {
    const state = useNet.getState();
    const remoteBag = state.inventory?.bags[c.id];
    const localBag = state.localBags[c.id] || (state.localStash && remoteBag);
    if (campaignSheet || (state.status === "online" && !localBag && remoteBag)) {
      return requestWeaponAmmo(c.id, weaponId, count);
    }
    const currentBag = personalBag(state, c.id);
    const bag = structuredClone(currentBag ?? arrangeInventory(c.inventory, c.stash).placed);
    const result = spendWeaponAmmo(bag, weaponId, count);
    if (typeof result !== "string") {
      if (currentBag) useNet.setState({ localBags: { ...state.localBags, [c.id]: bag } });
      else update((character) => { character.inventory = bag; });
    }
    return result;
  };
}
