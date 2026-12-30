import { Plugin, PluginSettingTab } from 'obsidian';
import type { SettingDefinitionItem } from 'obsidian';

import { Agents } from '#agents/part.ts';
import { aboutNote } from '#core/destination.ts';
import { vaultOf } from '#core/files.ts';
import { Shell } from '#core/shell.ts';
import { report } from '#core/ui.ts';
import { T3Part, T3_SETTINGS } from '#t3/part.ts';
import type { T3Settings } from '#t3/part.ts';

interface Settings extends T3Settings {
  name: string;
  cards: boolean;
}

export default class CommentsPlugin extends Plugin {
  override settings: Settings = { name: '', cards: true, ...T3_SETTINGS };
  readonly agents = new Agents(this);
  readonly t3 = new T3Part({
    plugin: this,
    settings: () => this.settings,
    save: () => this.save(),
    changed: () => this.shell.refresh(),
  });
  readonly shell: Shell = new Shell(this, {
    viewType: this.manifest.id,
    folder: 'Comment Threads',
    author: () => this.settings.name,
    destinations: [this.t3.destination, ...this.agents.destinations],
    about: async (note) => aboutNote(note, vaultOf(this.app.vault, note)),
    usual: () => null,
    linked: (text) => [text],
    extras: [],
    nobody: 'Only kept here',
    nothingWaiting: 'No comments waiting to be sent.',
    cards: {
      isOn: () => this.settings.cards,
      set: (isOn) => {
        this.settings.cards = isOn;
        this.save();
      },
    },
    titleOf: () => null,
  });

  override async onload(): Promise<void> {
    const saved: unknown = await this.loadData();
    if (saved && typeof saved === 'object')
      this.settings = { ...this.settings, ...saved };
    this.addChild(this.shell);
    this.registerDomEvent(window, 'beforeunload', () =>
      this.shell.comments.stop(),
    );
    this.addSettingTab(new SettingsTab(this));
    this.app.workspace.onLayoutReady(() => this.t3.start());
  }

  override onunload(): void {
    this.t3.stop();
  }

  save(): void {
    void this.saveData(this.settings).catch(report);
  }
}

class SettingsTab extends PluginSettingTab {
  readonly #plugin: CommentsPlugin;

  constructor(plugin: CommentsPlugin) {
    super(plugin.app, plugin);
    this.#plugin = plugin;
  }

  override getSettingDefinitions(): SettingDefinitionItem[] {
    const plugin = this.#plugin;
    return [
      {
        name: 'Your name',
        desc: 'Shown on your comments and in what is sent.',
        render: (setting) => {
          setting.addText((text) =>
            text.setValue(plugin.settings.name).onChange((value) => {
              plugin.settings.name = value.trim();
              plugin.save();
            }),
          );
        },
      },
      ...plugin.agents.settingDefinitions,
      ...plugin.t3.settingDefinitions(() => this.update()),
    ];
  }
}
