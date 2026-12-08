/**
 * cmdk desenli komut paleti: tek arama alani, filtrelenen liste,
 * ok tuslariyla gezinme, Enter ile calistirma.
 */

export class CommandPalette {
  constructor({ modal, input, list, commands, onRun }) {
    this.modal = modal;
    this.input = input;
    this.list = list;
    this.commands = commands;
    this.onRun = onRun;
    this.matches = [];
    this.active = 0;
    this.open = false;

    this.input.addEventListener("input", () => this.filter());
    this.input.addEventListener("keydown", (event) => this._onKey(event));
    this.list.addEventListener("click", (event) => {
      const item = event.target.closest("[data-command]");
      if (!item) return;
      const index = Number(item.dataset.command);
      this.run(index);
    });
  }

  setCommands(commands) {
    this.commands = commands;
    if (this.open) this.filter();
  }

  show() {
    this.open = true;
    this.modal.hidden = false;
    this.input.value = "";
    this.filter();
    requestAnimationFrame(() => this.input.focus());
  }

  hide() {
    this.open = false;
    this.modal.hidden = true;
    this.input.value = "";
  }

  toggle() {
    if (this.open) this.hide();
    else this.show();
  }

  filter() {
    const query = this.input.value.trim().toLocaleLowerCase("tr");
    const tokens = query.split(/\s+/).filter(Boolean);

    this.matches = this.commands.filter((command) => {
      if (tokens.length === 0) return true;
      const haystack = `${command.title} ${command.group || ""} ${command.keywords || ""}`
        .toLocaleLowerCase("tr");
      return tokens.every((token) => haystack.includes(token));
    });
    this.active = 0;
    this.render();
  }

  render() {
    this.list.replaceChildren();
    if (this.matches.length === 0) {
      const empty = document.createElement("div");
      empty.className = "palette__empty";
      empty.textContent = "Komut bulunamadı";
      this.list.appendChild(empty);
      return;
    }

    let lastGroup = null;
    this.matches.forEach((command, index) => {
      if (command.group && command.group !== lastGroup) {
        lastGroup = command.group;
        const title = document.createElement("div");
        title.className = "palette__group";
        title.textContent = command.group;
        this.list.appendChild(title);
      }

      const item = document.createElement("button");
      item.type = "button";
      item.className = "palette__item";
      item.dataset.command = String(index);
      item.setAttribute("role", "option");
      item.setAttribute("aria-selected", index === this.active ? "true" : "false");

      const title = document.createElement("span");
      title.textContent = command.title;
      item.appendChild(title);

      if (command.keys) {
        const kbd = document.createElement("kbd");
        kbd.textContent = command.keys;
        item.appendChild(kbd);
      }

      this.list.appendChild(item);
    });

    this._scrollIntoView();
  }

  _onKey(event) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      this.active = Math.min(this.active + 1, this.matches.length - 1);
      this.render();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      this.active = Math.max(this.active - 1, 0);
      this.render();
    } else if (event.key === "Enter") {
      event.preventDefault();
      this.run(this.active);
    } else if (event.key === "Escape") {
      event.preventDefault();
      this.hide();
    }
  }

  run(index) {
    const command = this.matches[index];
    if (!command) return;
    this.hide();
    try {
      command.run();
    } catch (error) {
      console.error("komut çalıştırılamadı", command.id, error);
    }
  }

  _scrollIntoView() {
    const current = this.list.querySelector('[aria-selected="true"]');
    if (current) current.scrollIntoView({ block: "nearest" });
  }
}

/** Kisayol tablosu — masaustu `config/shortcuts.py` ile ayni icerik. */
export const SHORTCUT_GROUPS = Object.freeze([
  {
    title: "Dosya",
    items: [
      ["Ctrl + O", "Dosya aç"],
      ["Ctrl + S", "Çeviriyi indir"],
    ],
  },
  {
    title: "Çeviri",
    items: [
      ["Ctrl + T", "Bu sayfayı çevir"],
      ["Ctrl + Shift + T", "Tüm belgeyi çevir"],
      ["Esc", "İptal et / kapat"],
    ],
  },
  {
    title: "Gezinme",
    items: [
      ["← / →", "Önceki / sonraki sayfa"],
      ["Ctrl + F", "Belgede ara"],
      ["Enter", "Sonraki eşleşme"],
      ["Shift + Enter", "Önceki eşleşme"],
    ],
  },
  {
    title: "Görünüm",
    items: [
      ["Ctrl + K", "Komut paleti"],
      ["Ctrl + /", "Kısayolları göster"],
      ["Ctrl + Shift + L", "Tema değiştir"],
      ["F9", "Odak modu"],
      ["+ / −", "Yakınlaştır / uzaklaştır"],
    ],
  },
  {
    title: "Fare",
    items: [
      ["Sürükle", "Seçilen kelimeyi / cümleyi çevir"],
      ["Tıkla", "Paragrafın tamamını aç"],
    ],
  },
]);
