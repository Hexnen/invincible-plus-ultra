/* moinens-obs-director: its recording "Kamera" user is a spectator (it records what players see), not a seat at the table. Barriers and player
   lists leave it out. With that module off (or not installed) this is always false, so nothing changes. */
export function isRecordingCamera(user) {
  const m = game.modules?.get?.("moinens-obs-director");
  try { return !!(user && m?.active && m.api?.isCamera?.(user, "seat")); } catch (e) { return false; }
}
