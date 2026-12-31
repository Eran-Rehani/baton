# Narration

## The voices (Kokoro, on this computer, nothing is sent anywhere)

`af_bella` American, female, lively: the default (of the male voices: `am_puck`) · `af_heart` American, female · `bf_emma` British, female · `am_michael` American, male · `am_fenrir` American, male, lower · `am_puck` American, male, lighter · `bm_george` British, male · `bm_fable` British, male, storyteller

Let the user choose by ear: `video voices FOLDER --text "a sentence of the film"` writes one file per voice. The model and the voices are free to use, also in public (Apache 2.0). Say in the credits or in your message that it is a computer voice.

## Numbers and symbols

How to write a narration is in `writing.md`. For the voice itself: say numbers as one would say them, "about eighty periods" and not "79.8"; the exact value may stand on screen. Write no symbols: "omega", "delta", "k times x". `1%`, `0.146`, `2,500` and `1973` are read correctly; a number like `1394` is read as a year ("thirteen ninety-four"), with a comma (`1,394`) as a number.

## Names and special words

`video(..., say_as={"Huygens": "high-gens", "Mathieu": "matt-yuh"})` changes only the sound. Captions keep the right spelling, and `n.until("Huygens")` still works. Exact sounds are possible with phonetic signs in slashes: `{"Mathieu": "/mˈætjə/"}`.

`video voice FOLDER` has a speech recognizer listen to every line and prints what it understood differently. It cannot know rare names, so "meant 'mathieu', heard 'matthew'" is good news. A missing or wrong ordinary word is not: change the sentence.

## The user's own voice

Give the lines names, `self.say("...", id="ring")`, and ask the user to record each one as `recorded/ring.m4a` in the video folder (wav, mp3 and aiff work too; one file per line, a quiet room, the phone's voice recorder is good enough). A line without a recording is spoken by the computer, so they can start with one. The words get their times from the recognizer, everything else stays the same. If the recording says something else than the text, change the text: it becomes the caption.

## Other languages

The computer voices here speak English. For another language use recordings. The recognizer here also knows only English, so for other languages the words are spread evenly over the line and `n.until()` is only roughly right.
