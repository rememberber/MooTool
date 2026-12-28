/** An asynchronous job can never persist history if private mode was enabled
 * at any time between its start and completion, even if it was disabled again. */
export class PrivacyHistoryGate {
  private generation = 0
  transition(previous: boolean, next: boolean): void {
    if (previous !== next) this.generation++
  }
  capture(privateMode: boolean): number | null {
    return privateMode ? null : this.generation
  }
  permits(token: number | null, privateMode: boolean): boolean {
    return token !== null && !privateMode && token === this.generation
  }
}
