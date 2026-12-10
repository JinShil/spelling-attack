// Control native media events without waiting for real time, including delivery after cancellation.
function controlVoice() {
    const controls = window.testVoice = { calls: [], active: 0, maximum: 0 };
    window.Audio = class extends EventTarget {
        paused = true;
        ended = false;
        duration = 1;
        play() {
            this.paused = this.ended = false;
            controls.active++;
            controls.maximum = Math.max(controls.maximum, controls.active);
            controls.calls.push(this.src);
            controls.late = () => this.dispatchEvent(new Event('ended'));
            const finish = () => {
                if (controls.finish !== finish) return;
                controls.finish = null;
                controls.active--;
                this.paused = this.ended = true;
                this.dispatchEvent(new Event('ended'));
            };
            controls.finish = finish;
            return Promise.resolve();
        }
        pause() {
            if (this.paused) return;
            this.paused = true;
            controls.active--;
            controls.finish = null;
            this.dispatchEvent(new Event('pause'));
        }
    };
}
function observeVoice() {
    const voice = window.testVoice = { calls: [], finished: [] };
    const play = HTMLMediaElement.prototype.play, observed = new WeakSet();
    HTMLMediaElement.prototype.play = function () {
        if (!observed.has(this)) {
            observed.add(this);
            this.addEventListener('ended', () => voice.finished.push(this.currentSrc || this.src));
        }
        voice.calls.push(this.src);
        return play.call(this);
    };
}
Object.defineProperty(window, 'speechSynthesis', { get() { throw new Error('Unexpected browser speech synthesis'); } });
