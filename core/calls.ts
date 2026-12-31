// Shared by the core and the interface. Calls that do something: they carry a key and are done only once, also when the connection
// breaks and the client sends them again.
export const DOES = new Set(
  (
    "send start answer interrupt configure release unqueue branch backTo takeover handoff crosscheck sendBack carryOn shrink ensemble synthesize " +
    "trigger fireTrigger winner leasePass leaseFree machineCancel connectionAdd connectionLogin connectionRemove projectAdd promptSave" +
    " ideaPour ideaAsIs ideaTakeLeft ideaNote ideaMerge ideaSplit ideaTalk ideaRewrite ideaSetup ideaSettle ideaPush copyIn copyAway copyAsk" +
    " modelServerAdd folderPut delete binBack merge pictureMake pictureStart pictureRetry pictureOwn pictureGive pictureSave pictureInto recap privateEnd privateSaveFile" +
    " sleepStart sleepCountdown sleepCancel sleepStopOne sleepSkipWrap sleepResumeNow sleepDismiss" +
    " makeDir historyUpdate historyStop historyRefreshOne suggestRun suggestDismiss suggestBack todoSettle todoBack todoDue todoPush todoAnswer overviewRun"
  ).split(" "),
);
/** After this time a client no longer sends a call again: the person has moved on, and an old instruction must not surprise them. */
export const PATIENCE = 90_000;
/** From this many tokens on a conversation is long (core/cache.ts, ui/Cost.tsx). Claude Code's own windows use the same number. */
export const LONG = 200_000;
