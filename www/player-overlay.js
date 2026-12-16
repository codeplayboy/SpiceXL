export class PlayerMenuPortal {
  constructor(documentRef = document) {
    this.document = documentRef;
    this.activeMenu = null;
    this.placeholder = null;
    this.layer = null;
    this.onKeyDown = event => {
      if (event.key === 'Escape') this.close();
    };
  }

  open(menu) {
    if (!menu) return false;
    this.close();
    const doc = this.document;
    this.activeMenu = menu;
    const fullscreenFrame = doc.fullscreenElement?.matches?.('.watch-frame') ? doc.fullscreenElement : null;
    const mobile = doc.documentElement.classList.contains('is-android') || doc.defaultView.matchMedia('(max-width: 700px)').matches;
    if (!mobile && !fullscreenFrame) {
      menu.classList.add('open');
      return true;
    }

    this.placeholder = doc.createComment('player-menu-anchor');
    menu.before(this.placeholder);
    this.layer = doc.createElement('div');
    this.layer.className = `player-menu-portal${fullscreenFrame ? ' is-fullscreen' : ''}`;
    this.layer.setAttribute('data-player-menu-portal', '');
    const backdrop = doc.createElement('button');
    backdrop.type = 'button';
    backdrop.className = 'player-menu-backdrop';
    backdrop.setAttribute('aria-label', 'Close player menu');
    backdrop.addEventListener('click', () => this.close());
    this.layer.append(backdrop, menu);
    (fullscreenFrame || doc.body).append(this.layer);
    menu.classList.add('open');
    menu.setAttribute('role', 'dialog');
    menu.setAttribute('aria-modal', 'true');
    doc.addEventListener('keydown', this.onKeyDown);
    return true;
  }

  close() {
    const hadMenu = Boolean(this.activeMenu);
    if (!this.layer) {
      this.activeMenu?.classList.remove('open');
      this.activeMenu = null;
      if (hadMenu) this.document.dispatchEvent(new this.document.defaultView.Event('player-menu-closed'));
      return;
    }
    const menu = this.activeMenu;
    if (menu) {
      menu.classList.remove('open');
      menu.removeAttribute('role');
      menu.removeAttribute('aria-modal');
      if (this.placeholder?.isConnected) this.placeholder.replaceWith(menu);
    }
    this.layer.remove();
    this.document.removeEventListener('keydown', this.onKeyDown);
    this.activeMenu = null;
    this.placeholder = null;
    this.layer = null;
    if (hadMenu) this.document.dispatchEvent(new this.document.defaultView.Event('player-menu-closed'));
  }
}
