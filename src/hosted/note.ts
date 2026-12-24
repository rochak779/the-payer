/** Shown wherever a visitor to the hosted demo types something that goes to an AI service. */
export function hostedNote(env: Record<string, string | undefined> = process.env): string | null {
  return env.HOSTED === '1' ? "Test money only. Your text is sent to an AI service, so don't enter anything personal." : null;
}
