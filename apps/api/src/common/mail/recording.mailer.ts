import { Mail, Mailer } from './mail.interface';

/** The mailer the tests use. Keeps what was sent so a test can read it. */
export class RecordingMailer implements Mailer {
  readonly sent: Mail[] = [];
  private readonly failing = new Set<string>();
  private readonly throwing = new Set<string>();

  send(mail: Mail): Promise<boolean> {
    if (this.throwing.has(mail.to)) return Promise.reject(new Error('mailer exploded'));
    // A refused message is not recorded: it never reached anyone's inbox.
    if (this.failing.has(mail.to)) return Promise.resolve(false);
    this.sent.push(mail);
    return Promise.resolve(true);
  }

  /** Every message to one address, oldest first. */
  to(address: string): Mail[] {
    return this.sent.filter((mail) => mail.to === address);
  }

  /** Makes every send to this address report failure, like a provider outage. */
  failFor(address: string): void {
    this.failing.add(address);
  }

  /** Makes every send to this address throw, for code that must survive a misbehaving mailer. */
  throwFor(address: string): void {
    this.throwing.add(address);
  }

  /** Ends any failure set up by failFor or throwFor. */
  recover(): void {
    this.failing.clear();
    this.throwing.clear();
  }

  clear(): void {
    this.sent.length = 0;
    this.recover();
  }
}
