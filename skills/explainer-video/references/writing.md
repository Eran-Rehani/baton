# Writing: the story and the narration

Read this before you write a storyboard or a sentence of narration. How a film is written matters more than how it looks or which voice speaks.

*Condensed from the guides `pedagogy.md` and `narration-style.md` of [3brown1blue](https://github.com/rishiskhare/3brown1blue) by Rishi Khare (MIT), who measured 14 narrations of Grant Sanderson (3Blue1Brown), about 52,000 words. Shortened, reworded, and extended for short films about research. Not affiliated with 3Blue1Brown; do not imitate its characters or logo.*

## The plan

Fill this in first. If one line stays empty, the film is not ready to be written.

```
QUESTION       the puzzle, on screen within 20 seconds
AHA            the one moment the film is built around
EXAMPLE        the one concrete case that stays on screen, with real numbers
NAIVE ATTEMPT  what a clever viewer would think first, and where exactly it fails
THREAD         what grows step by step: a formula that gains a term, a plot that gains a curve
LAST SENTENCE  the answer to the question of the beginning
```

The arc that follows from it: puzzle, obvious explanation and its failure, the key idea (slowest, most time), what is still missing, comparison with the data, answer.

## How the explanation is built

- **One example, all the way.** Keep one plot or one object front and centre and let every idea act on it. A film with one plot that grows is easier to follow than a film with six plots.
- **One new thing per beat.** If two things appear at once, split the beat.
- **Picture, then word, then formula.** A formula sums up something the viewer has already seen. Let its terms come from the picture (`FromCopy`) or from the formula before it (`TransformTex`).
- **Decide what to ignore.** At every beat, dim what is not being talked about (`dim`, `focus_on`) and bring it back when it is needed. More than three bright things are too many.
- **Let the naive idea have its moment.** Say why it is attractive before you show where it breaks.
- **Slow down at the aha,** and leave two seconds of quiet picture after it.

## The narration

Write **paragraphs**, one or two for each scene, and give each to one `self.say(...)`. A paragraph spoken in one go has a melody; single sentences sound like a list being read out.

| | 3Blue1Brown | What follows for us |
|---|---|---|
| Sentence length | mean 25 words, many above 30 | long sentences chained with commas and "and", 15 to 30 words |
| Very short sentences | 3 % | rare, as a beat after a build-up |
| Sentences that begin with And, So, But, Now | about 1 in 5 | yes; never "Furthermore", "Moreover" |
| "you" / "we, let's" | 21 / 12 per 1000 words | talk to the viewer |
| Questions | 5 %, in puzzles more | one or two real ones |
| Exclamation marks, hype words | practically none | none |
| Pace | 185 words a minute | Bella at 0.9: about 160, so 100 words last 37 seconds |

1. Open on the object or the puzzle, never on an agenda ("In this video ...").
2. Describe first, name afterwards: "the spring ties each pendulum to the next", then the term.
3. Point with *this* and a noun, "this ripple", "this sum", while the picture shows which one. Never "as you can see".
4. Narrate motion while it happens: "they drift out of step, and their sum dies away".
5. "You might think ..., but ..." is the best frame for the naive attempt.
6. Speak symbols as words with their meaning, never as a string of letters.
7. Hedge as people do ("about", "nearly", "a little"), and be candid about choices and limits.
8. End on the answer to the opening question, with a takeaway in one sentence. No new idea at the end.

What makes a text sound like a machine: fragments with a colon ("Equal scores: a coin flip."), triplets ("simple, elegant and powerful"), signposts ("Here's the thing", "In other words", "It's important to note"), sentences that all have the same length, a constant stream of questions.

**For films about research, one rule comes first: the source decides.** A flowing sentence easily claims more than the paper does. Go through the finished text once and ask of every clause where it stands in the source. "Agrees" needs a number behind it, "explains" is not "predicts", a limit that the paper states belongs into the film.

## Paragraphs and cues

```python
with self.say("""After eighty periods this ringing has almost died, and you might blame friction. But then it comes back,
                 to more than four fifths of its strength.""") as n:
    self.play(tip.animate..., run_time=n.to("almost died"))     # arrives exactly with the words
    n.until(1)                                                   # waits for the second sentence (they are counted from 0)
    self.play(..., run_time=n.span(1) * 0.8)                     # lasts most of that sentence
```

Animate **during** the paragraph. If the picture needs a pause, end the block and `self.wait(1)`.

`video voice FOLDER` compares the text with the table above and lists what sounds wrong. It is advice: a 90-second film may break a rule for a reason.
