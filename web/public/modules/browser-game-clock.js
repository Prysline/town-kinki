// Browser projection of the server game clock, not a second game-time authority.
export function createBrowserGameClock(now=()=>Date.now()){
  let syncedGameMs=now();
  let syncedAtRealMs=now();
  const browserGameNow=()=>syncedGameMs+Math.max(0,now()-syncedAtRealMs);
  function syncGameClock(gameTimeMs){
    syncedGameMs=gameTimeMs??now();
    syncedAtRealMs=now();
  }
  return {browserGameNow,syncGameClock};
}
