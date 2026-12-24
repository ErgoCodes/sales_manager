/** An error whose message is written for the user, in Spanish. `safeWrite` shows it as it is. */
export class UserError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UserError';
  }
}
