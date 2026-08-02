/*:
 * @target MZ
 * @plugindesc Scales the game to fit the device: maximizes the window and stretches the canvas.
 * @author Copilot
 *
 * @param Maximize
 * @text Maximize Window (desktop)
 * @type boolean
 * @default true
 *
 * @param Fullscreen
 * @text Start in Fullscreen
 * @type boolean
 * @default false
 *
 * @help
 * Stretch mode keeps the aspect ratio while filling the window, so the
 * game no longer opens in a small 816x624 box. F3 still toggles stretch,
 * F4 still toggles fullscreen.
 */

(() => {
    "use strict";

    const params = PluginManager.parameters("FitToScreen");
    const maximize = String(params.Maximize || "true").toLowerCase() === "true";
    const fullscreen = String(params.Fullscreen || "false").toLowerCase() === "true";

    // Stretch the canvas to the window in browsers too, not just NW.js/mobile.
    Graphics._defaultStretchMode = function() {
        return true;
    };

    const _adjustWindow = Scene_Boot.prototype.adjustWindow;
    Scene_Boot.prototype.adjustWindow = function() {
        if (Utils.isNwjs() && maximize) {
            try {
                nw.Window.get().maximize();
            } catch (_e) {
                _adjustWindow.call(this);
            }
        } else {
            _adjustWindow.call(this);
        }
        if (fullscreen) {
            Graphics._requestFullScreen();
        }
    };
})();
