import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Graphene from 'gi://Graphene';
import Shell from 'gi://Shell';
import {Extension, InjectionManager} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Background from 'resource:///org/gnome/shell/ui/background.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

// What ~/.config/wallpaper-transitions/config.json can change. The defaults are swww's, as arch-hyprland uses it.
const DEFAULTS = {
    folder: '~/Pictures/wallpapers',
    minutes: 10,         // how often the wallpaper changes; 0 leaves it alone
    transition: 'any',   // grow, outer, wipe, wave, fade, any (grow or outer), or random (any of them)
    seconds: 3,          // how long a transition takes
};
const KINDS = ['grow', 'outer', 'wipe', 'wave', 'fade'];
const IMAGE_FILE = /\.(jpe?g|png|webp)$/i;
// swww's default easing curve
const EASING = [new Graphene.Point({x: 0.54, y: 0}), new Graphene.Point({x: 0.34, y: 0.99})];
// Every monitor and the overview swap their own background, a moment apart; they share one transition.
const SHARED_FOR_US = 2_000_000;
const LOG_TAG = '[wallpaper-transitions]';

// The old wallpaper stays on top of the new one while it disappears: it is drawn only where mask is 1.
const DECLARATIONS = `
uniform float progress;
uniform float kind;       // 0 grow, 1 outer, 2 wipe, 3 wave
uniform vec2 center;      // where grow and outer start, 0 to 1 across the monitor
uniform float aspect;     // the monitor's width over its height, so circles stay round
uniform vec2 direction;   // the way the edge of wipe and wave travels
`;
const CODE = `
vec2 p = vec2(cogl_tex_coord_in[0].x * aspect, cogl_tex_coord_in[0].y);
float soft = 0.004;
float mask;
if (kind < 1.5) {
    vec2 c = vec2(center.x * aspect, center.y);
    float reach = max(max(distance(c, vec2(0.0, 0.0)), distance(c, vec2(aspect, 0.0))),
                      max(distance(c, vec2(0.0, 1.0)), distance(c, vec2(aspect, 1.0))));
    float d = distance(p, c);
    if (kind < 0.5) {
        float r = mix(-soft, reach + soft, progress);
        mask = smoothstep(r - soft, r, d);
    } else {
        float r = mix(reach + soft, -soft, progress);
        mask = 1.0 - smoothstep(r - soft, r, d);
    }
} else {
    float wave = kind > 2.5 ? 0.03 : 0.0;
    float s = dot(p, direction) + wave * sin(dot(p, vec2(-direction.y, direction.x)) * 40.0);
    float a = direction.x * aspect;
    float lo = min(min(0.0, a), min(direction.y, a + direction.y)) - wave - soft;
    float hi = max(max(0.0, a), max(direction.y, a + direction.y)) + wave + soft;
    float edge = mix(lo, hi, progress);
    mask = smoothstep(edge - soft, edge, s);
}
cogl_color_out *= mask;
`;

const TransitionEffect = GObject.registerClass(
class TransitionEffect extends Shell.GLSLEffect {
    vfunc_build_pipeline() {
        this.add_glsl_snippet(Cogl.SnippetHook.FRAGMENT, DECLARATIONS, CODE, false);
    }

    set(uniforms) {
        for (const [name, value] of Object.entries(uniforms)) {
            const values = Array.isArray(value) ? value : [value];
            this.set_uniform_float(this.get_uniform_location(name), values.length, values);
        }
        this.queue_repaint();
    }
});

function shuffle(items) {
    for (let i = items.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [items[i], items[j]] = [items[j], items[i]];
    }
    return items;
}

export default class WallpaperTransitionsExtension extends Extension {
    enable() {
        this._config = this._loadConfig();
        this._background = new Gio.Settings({schema_id: 'org.gnome.desktop.background'});
        this._queue = [];
        this._shared = null;

        const extension = this;
        this._injections = new InjectionManager();
        this._injections.overrideMethod(Background.BackgroundManager.prototype, '_swapBackgroundActor',
            swap => function () {
                const transition = extension._transitionNow();
                if (transition.kind === 'fade' || Main.layoutManager.screenTransition.visible) {
                    swap.call(this);
                    return;
                }
                // What GNOME's own swap does before fading the old wallpaper out
                const oldActor = this.backgroundActor;
                this.backgroundActor = this._newBackgroundActor;
                this._newBackgroundActor = null;
                this.emit('changed');
                extension._reveal(oldActor, transition);
            });

        if (this._config.minutes > 0) {
            this._timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, Math.round(this._config.minutes * 60),
                () => {
                    this._next();
                    return GLib.SOURCE_CONTINUE;
                });
        }
    }

    disable() {
        if (this._timer) {
            GLib.Source.remove(this._timer);
            this._timer = 0;
        }
        // A transition already running finishes on its own
        this._injections.clear();
        this._injections = null;
        this._background = null;
        this._queue = null;
        this._shared = null;
    }

    // ---- transitions ------------------------------------------------------------------------------------------

    // One transition for a whole wallpaper change, picked the first time a monitor asks for it.
    _transitionNow() {
        const now = GLib.get_monotonic_time();
        if (this._shared && now - this._shared.at < SHARED_FOR_US)
            return this._shared;

        let kind = this._config.transition;
        if (kind === 'any')
            kind = Math.random() < 0.5 ? 'grow' : 'outer';
        else if (kind === 'random' || !KINDS.includes(kind))
            kind = KINDS[Math.floor(Math.random() * KINDS.length)];
        const angle = Math.random() * 2 * Math.PI;
        this._shared = {
            at: now,
            kind,
            center: [Math.random(), Math.random()],
            direction: [Math.cos(angle), Math.sin(angle)],
        };
        return this._shared;
    }

    // Makes the old wallpaper disappear over the new one, then removes it, like GNOME's fade does.
    _reveal(oldActor, {kind, center, direction}) {
        try {
            const effect = new TransitionEffect();
            oldActor.add_effect(effect);
            effect.set({
                progress: 0,
                kind: ['grow', 'outer', 'wipe', 'wave'].indexOf(kind),
                center,
                aspect: oldActor.width / Math.max(oldActor.height, 1),
                direction,
            });
            const timeline = new Clutter.Timeline({actor: oldActor, duration: Math.round(this._config.seconds * 1000)});
            timeline.set_cubic_bezier_progress(...EASING);
            timeline.connect('new-frame', () => effect.set({progress: timeline.get_progress()}));
            timeline.connect('completed', () => oldActor.destroy());
            oldActor.connect('destroy', () => timeline.stop());
            timeline.start();
        } catch (e) {
            console.error(`${LOG_TAG} could not animate the change: ${e.message}`);
            oldActor.destroy();
        }
    }

    // ---- switching ----------------------------------------------------------------------------------------------

    // Shows the next picture from the folder. They come in a shuffled order, and each one once per round.
    _next() {
        if (!this._queue.length) {
            const current = this._background.get_string('picture-uri');
            this._queue = shuffle(this._listWallpapers().filter(uri => uri !== current));
        }
        const uri = this._queue.pop();
        if (!uri)
            return;
        this._background.set_string('picture-options', 'zoom');
        this._background.set_string('picture-uri', uri);
        this._background.set_string('picture-uri-dark', uri);
    }

    _listWallpapers() {
        const folder = Gio.File.new_for_path(this._config.folder.replace(/^~(?=\/|$)/, GLib.get_home_dir()));
        const uris = [];
        try {
            const children = folder.enumerate_children('standard::name,standard::type', Gio.FileQueryInfoFlags.NONE,
                null);
            for (let info; (info = children.next_file(null));) {
                if (info.get_file_type() === Gio.FileType.REGULAR && IMAGE_FILE.test(info.get_name()))
                    uris.push(folder.get_child(info.get_name()).get_uri());
            }
        } catch (e) {
            console.error(`${LOG_TAG} could not read ${folder.get_path()}: ${e.message}`);
        }
        return uris;
    }

    _loadConfig() {
        const path = GLib.build_filenamev([GLib.get_user_config_dir(), 'wallpaper-transitions', 'config.json']);
        try {
            const [, bytes] = GLib.file_get_contents(path);
            return {...DEFAULTS, ...JSON.parse(new TextDecoder().decode(bytes))};
        } catch (_e) {
            return {...DEFAULTS}; // no config file, or one that can't be read
        }
    }
}
