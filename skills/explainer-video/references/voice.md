# Narration

## The usual voices (Kokoro, on this computer, nothing is sent anywhere)

`af_bella` American, female, lively: the default (of the male voices: `am_puck`) · `af_heart` American, female · `bf_emma` British, female · `am_michael` American, male · `am_fenrir` American, male, lower · `am_puck` American, male, lighter · `bm_george` British, male · `bm_fable` British, male, storyteller

Let the user choose by ear: `video voices FOLDER --text "a sentence of the film"` writes one file per voice. The model and the voices are free to use, also in public (Apache 2.0). Say in the credits or in your message that it is a computer voice.

## More natural voices (Ming 3.0, on a Mac, nothing is sent anywhere)

`UK_Charlotte` British, female: the best liked in a blind test of nine voices · `UK_George` British, male · `US_Emma` American, female · `US_James` American, male, fast

They sound more like a person, and are free to use, also in public (MIT licence). `video doctor` says whether they are there. If not, and the user wants one: in Baton the sheet *Make a 3b1b video* fetches Charlotte when she is chosen. Without Baton ask the user first, then run `scripts/setup_ming.sh`: about 3.5 GB in a folder of their own, only on a Mac with Apple's own chip and macOS 15 or newer. Then `video(..., voice="UK_Charlotte")`.

What is different with them:

- They take about half as long as the speech itself, and 3 GB of memory. `video voice FOLDER` speaks all lines in one go, so run it before the first preview. What has been spoken is kept.
- They need the graphics chip. A sandbox, such as that of Codex, does not give it, and the message says so. Run `video voice` outside of the sandbox then; everything after it works inside, as long as no text changes.
- They read no phonetic signs. A name that comes out wrong gets a spelling, `say_as={"Mathieu": "matt-yuh"}`, or both: `{"Mathieu": "/mˈætjə/ matt-yuh"}` (the signs for Kokoro, the spelling for Ming).
- Now and then they say a wrong word. The recognizer listens to every paragraph, and one with a wrong ordinary word is spoken again, up to three times. The times of the words come from the recognizer, too: half of them are right within 0.04 s, 99 of 100 within 0.21 s. Rarely it loses the times of half a minute; the program notices and listens again in another way.

## Numbers and symbols

How to write a narration is in `writing.md`. For the voice itself: say numbers as one would say them, "about eighty periods" and not "79.8"; the exact value may stand on screen. Write no symbols: "omega", "delta", "k times x". `1%`, `0.146`, `2,500` and `1973` are read correctly; a number like `1394` is read as a year ("thirteen ninety-four"), with a comma (`1,394`) as a number. (The Ming voices read it as a number in any case, and as a year only after in, since, from or until.)

## Names and special words

`video(..., say_as={"Huygens": "high-gens", "Mathieu": "matt-yuh"})` changes only the sound. Captions keep the right spelling, and `n.until("Huygens")` still works. Exact sounds are possible with phonetic signs in slashes: `{"Mathieu": "/mˈætjə/"}`.

`video voice FOLDER` has a speech recognizer listen to every line and prints what it understood differently. It cannot know rare names, so "meant 'mathieu', heard 'matthew'" is good news. A missing or wrong ordinary word is not: change the sentence.

## The user's own voice

Give the lines names, `self.say("...", id="ring")`, and ask the user to record each one as `recorded/ring.m4a` in the video folder (wav, mp3 and aiff work too; one file per line, a quiet room, the phone's voice recorder is good enough). A line without a recording is spoken by the computer, so they can start with one. The words get their times from the recognizer, everything else stays the same. If the recording says something else than the text, change the text: it becomes the caption.

## Other languages

The computer voices here speak English. For another language use recordings. The recognizer here also knows only English, so for other languages the words are spread evenly over the line and `n.until()` is only roughly right.
