# The independent fact check

Whoever wrote the text reads over their own mistakes. In all five films that were checked this way so far, another model found real ones: electrons that streamed past the wrong particles, two bars in the wrong proportion, "70 times rarer" where the source says 70 times less mass. Some of them came from the fact sheet itself, so the checker gets the source and not only `facts.md`.

**When:** after the preview is good, before the final film. **What it needs:** the captions `out/*_preview.srt` (what is said, with times), the stills `out/stills/`, `scenes.py`, `facts.md`, the source itself and the stored data.

**Who, in this order:**
1. Another model family with fresh eyes, for example through Baton (`start_agent`, a mid-tier model, effort high, read only) or another command line program that is installed and signed in.
2. A subagent of your own that knows nothing of your conversation.
3. If neither is possible: do it yourself as a separate pass, sentence by sentence with the source open, and tell the user that nobody independent has checked the film.

The user has asked for this check in every film: that is the request for this one checker, also where you otherwise start other agents only when asked. It must cost no money beyond the subscriptions.

## The task to send (fill in the paths, leave out what does not exist)

```
Check the facts of a short explainer film. Read only: change nothing, start nothing long.
Film: FOLDER. Spoken text with times: FOLDER/out/NAME_preview.srt. Pictures: every sheet in FOLDER/out/stills/. Code of the pictures: FOLDER/scenes.py. Fact sheet of the author: FOLDER/facts.md (it can be wrong, too).
The source decides: PATHS OF THE PAPER, CHAPTER, DATA. For textbook knowledge, derive or calculate it yourself.

1. Every spoken sentence and every number, label, formula and unit on the screen: where does it stand in the source (file and line)? Is it right, wrong, or does it say more than the source does ("explains" for "agrees with", "always" for one run, a limit left out)?
2. Recalculate the numbers that can be calculated, also ratios and "times larger". Plot or read the stored data at two or three places and compare with the curves.
3. The pictures: does everything move in the right direction, are sizes that are compared in the right proportion or marked as not to scale, are signs, axes and colours right, is every sketch marked as schematic?
4. Would a viewer from another field take away something wrong, although each sentence is right?

The film speaks to people from another field: a simple wording is fine as long as it leads nobody to a wrong idea. Report at most 40 lines, the worst first:
MUST CHANGE: false, or misleading for the viewer (time, the words, what the source says with file and line, a correct wording that is just as short and simple).
COULD BE MORE EXACT: at most five, one line each.
MISTAKES IN THE SOURCE ITSELF: file and line, what does not fit.
Then one line: how many sentences and pictures you checked, and what you could not check. No praise, no list of what is right, no matters of taste.
```

## After it

Look up every finding in the source before you change anything: checkers err, too. Repair everything under MUST CHANGE that holds and would really mislead a viewer. Of the rest take only what costs no extra words: a hedge in every sentence kills a film, and one honest sentence about the limits does more. Correct `facts.md` as well. Then preview the changed scenes and look at them again. A second check is needed only if you wrote new sentences with new claims. Tell the user in two or three lines what was found and changed, and separately what seems wrong in the source itself. Do not change the source.
