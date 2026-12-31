/** How many times longer a test may wait for something on this computer. SLOW=3 is for the ones of GitHub, which draw pages without a graphics card. A
 * limit only says when to give up: with a larger one nothing passes that should not. */
export const SLOW = Math.min(10, Math.max(1, Number(process.env.SLOW) || 1));
