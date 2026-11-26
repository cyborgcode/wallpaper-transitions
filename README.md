# Wallpaper Transitions

GNOME Shell 50 extension that changes the wallpaper from a folder every few minutes, with the transitions of
[swww](https://github.com/LGFae/swww) instead of GNOME's fade: the new wallpaper grows out of a circle, closes in from
the edges, or sweeps across in a straight or wavy line.

It brings to GNOME the wallpaper switching of Hyprland setups like
[binnewbs/arch-hyprland](https://github.com/binnewbs/arch-hyprland), which run `swww img --transition-type any
--transition-fps 60`. swww itself can't run on GNOME, which doesn't offer the Wayland layer it draws on.

## How it works

When the wallpaper changes, GNOME puts the new picture under the old one and fades the old one out. This extension
replaces that fade with a shader on the old picture that hides it bit by bit: in a growing circle, a shrinking circle,
or behind a moving edge. It uses swww's timing: 3 seconds with swww's easing curve, at the screen's frame rate.

Every monitor and the overview animate the same transition. Any wallpaper change gets it, including one made in
Settings.

## Transitions

| Name | What you see |
| --- | --- |
| `grow` | The new wallpaper grows out of a circle from a random spot |
| `outer` | The new wallpaper closes in from the edges toward a random spot |
| `wipe` | A straight edge sweeps across at a random angle |
| `wave` | A wavy edge sweeps across at a random angle |
| `fade` | GNOME's own fade |
| `any` | `grow` or `outer`, like swww's `any` (the default) |
| `random` | Any of the above |

## Install

```sh
git clone https://github.com/cyborgcode/wallpaper-transitions.git
cd wallpaper-transitions
./install.sh
```

Put your wallpapers (JPEG, PNG or WebP) in `~/Pictures/wallpapers`, then log out and back in. Every 10 minutes the
next one appears, in a shuffled order that shows each picture once per round.

`./uninstall.sh` turns it off and removes it.

## Settings

Create `~/.config/wallpaper-transitions/config.json` with any of these, then log out and back in:

```json
{
  "folder": "~/Pictures/wallpapers",
  "minutes": 10,
  "transition": "any",
  "seconds": 3
}
```

`minutes` set to 0 stops the switching but keeps the transitions for changes you make yourself.

## License

GPL-3.0-or-later. See [LICENSE](LICENSE).
