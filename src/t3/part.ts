import type { Plugin, SettingDefinitionRender } from 'obsidian';

import type { Receiver } from '#core/destination.ts';
import { notify, report } from '#core/ui.ts';

import { STILL_VALID, T3 } from './client.ts';
import { T3Destination } from './destination.ts';
import { postHere } from './http.ts';

/** What this part keeps in the plugin's settings. */
export interface T3Settings {
  /** T3 on this Mac. */
  t3: string;
  /** The thread chosen last. */
  lastThread: Receiver | null;
}
export const T3_SETTINGS: T3Settings = {
  t3: 'http://127.0.0.1:3773',
  lastThread: null,
};

/** Signing in to T3, and `@t3`. */
export class T3Part {
  readonly client: T3;
  readonly destination: T3Destination;
  readonly #settings: () => T3Settings;
  readonly #save: () => void;
  readonly #changed: () => void;

  constructor(options: {
    plugin: Plugin;
    settings: () => T3Settings;
    save: () => void;
    /** What a repeat would do depends on the sign-in. */
    changed: () => void;
  }) {
    const { app, manifest } = options.plugin;
    const secret = `${manifest.id}-t3`;
    this.#settings = options.settings;
    this.#save = options.save;
    this.#changed = options.changed;
    this.client = new T3({
      client: manifest,
      http: postHere(),
      secrets: {
        read: () => app.secretStorage.getSecret(secret),
        write: (value) => app.secretStorage.setSecret(secret, value),
      },
    });
    this.destination = new T3Destination(this.client, {
      signIn: () => void this.signIn().catch(report),
      last: () => {
        const { key, name, detail } = this.#settings().lastThread ?? {};
        return typeof key === 'string' && typeof name === 'string'
          ? { to: 't3', key, name, ...(detail && { detail }) }
          : null;
      },
      setLast: (receiver) => {
        this.#settings().lastThread = receiver;
        this.#save();
      },
    });
  }

  start(): void {
    if (!this.client.hasExpired) return;
    notify(
      createFragment((fragment) => {
        fragment.createSpan({ text: 'Your sign-in to T3 has expired. ' });
        const button = fragment.createEl('button', { text: 'Sign in again' });
        button.addEventListener('click', () => {
          void this.signIn().catch(report);
        });
      }),
    );
  }

  stop(): void {
    this.client.cancelSignIn();
  }

  async signIn(): Promise<void> {
    notify('Approve the sign-in in your browser, then come back.');
    const isEnded = await this.client.signInAt(this.#settings().t3, (url) =>
      window.open(url),
    );
    this.destination.forget();
    notify('Signed in to T3. Type @t3 in a comment to choose a thread.');
    if (!isEnded) notify(STILL_VALID);
    this.#changed();
  }

  async signOut(): Promise<void> {
    const isEnded = await this.client.signOut();
    this.destination.forget();
    notify(isEnded ? 'Signed out of T3.' : STILL_VALID);
    this.#changed();
  }

  settingDefinitions(redraw: () => void): SettingDefinitionRender[] {
    const { signedIn, hasExpired } = this.client;
    const until = signedIn?.until.toLocaleDateString(undefined, {
      month: 'long',
      day: 'numeric',
    });
    const [state, action] = signedIn
      ? [`Signed in until ${until}`, 'Sign out']
      : hasExpired
        ? ['Your sign-in has expired', 'Sign in again']
        : ['Not signed in', 'Sign in'];
    return [
      {
        name: 'T3 Code',
        render: (setting) => {
          setting.setHeading();
        },
      },
      {
        name: state,
        desc: signedIn
          ? 'Type @t3 in a comment to send it to a thread on any linked Mac.'
          : 'Opens a page of T3 in your browser, where you approve it. Choose Full access there to reach threads that run with full access.',
        render: (setting) => {
          setting.addButton((button) => {
            button.setButtonText(action).onClick(async () => {
              button.setDisabled(true);
              try {
                await (signedIn ? this.signOut() : this.signIn());
              } catch (error) {
                report(error);
              }
              redraw();
            });
            if (!signedIn) button.setCta();
          });
        },
      },
      {
        name: 'Address of T3',
        desc: 'T3 on this Mac. It reaches the linked Macs by itself.',
        render: (setting) => {
          setting.addText((text) =>
            text.setValue(this.#settings().t3).onChange((value) => {
              this.#settings().t3 = value.trim();
              this.#save();
            }),
          );
        },
      },
    ];
  }
}
