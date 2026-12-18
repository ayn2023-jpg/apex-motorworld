"""Native audio output for the RPM, load, and aircraft mix."""

import logging
import math
from threading import Lock

from engine.background import asset_workers

import miniaudio
import numpy as np

RATE = 48000
PERIOD = 4096
EXHAUST = (0,1,.57,.31,.43,.19,.26,.11,.16,.083,.097,.057,.036,.045,.027,.020)
INTAKE = (0,1,.15,.19,.24,.094,.10,.060,.040)


def wave_table(harmonics):
    angles = np.arange(PERIOD) * (math.tau / PERIOD)
    return sum(gain * np.sin(i*angles) for i,gain in enumerate(harmonics))


def clamp(value, lower=0., upper=1.):
    return min(upper,max(lower,value))


class VehicleAudio:
    def __init__(self):
        self.device = None
        self.lock = Lock()
        self.opening = False
        self.closed = False
        self.params = (0.,0.,0.,0.,0.,0.)
        self.samples = None
        self.previous = np.zeros(6)
        self.volume = .66
        self.exhaust = wave_table(EXHAUST)
        self.intake = wave_table(INTAKE)
        self.phase = [0.,0.]
        self.rng = np.random.default_rng(365917)
        self.noise = self.rng.uniform(-1.,1.,RATE*3)
        self.noise = np.convolve(self.noise,np.ones(20)/20,mode="same")
        self.noise_cursor = 0
        self.low = 0.

    def start(self):
        with self.lock:
            if self.device or self.opening or self.closed:
                return
            self.opening = True
        asset_workers.submit(self._open)

    def _open(self):
        device = None
        try:
            device = miniaudio.PlaybackDevice(output_format=miniaudio.SampleFormat.FLOAT32,nchannels=1,
                                                  sample_rate=RATE,buffersize_msec=60)
            self.samples = self.stream()
            next(self.samples)
            device.start(self.samples)
            with self.lock:
                if not self.closed:
                    self.device,device = device,None
        except (miniaudio.MiniaudioError, OSError):
            logging.getLogger(__name__).exception("Native audio output unavailable")
        finally:
            with self.lock:
                self.opening = False
            if device:
                device.close()

    def update(self, state, spec, fly, cabin):
        speed = abs(state["v"])
        if fly:
            jet = .12 + state["throttle"]*.74 if not state["crashed"] else 0.
            self.params = (0.,0.,0.,0.,jet*.41,self.volume*(.61 if cabin else .81))
            return
        rpm = state["rpm"]/60.
        wet = state.get("flood",0.)
        electric = spec["profile"] == "electric"
        pull = max(state["throttle"],state["brake"]*.68 if state["v"]<0 else 0.)
        cycles = {"super":4,"touring":3,"muscle":4}.get(spec["profile"],2)
        firing = rpm * (1.62 if electric else cycles)
        shifting = state["shift"] > 0
        running = clamp(state["rpm"]/spec["idle"]) * (1-wet)**1.6
        exhaust = (.060+pull*.145)*running*(.29 if electric else 1.)*spec.get("exhaust",1.)*(.48 if shifting else 1.)
        intake = (.027+pull*.081)*running*(1.17 if electric else .72)
        road = clamp(speed*.0036,0.,.20)+clamp(speed*.0013,0.,.29)
        self.params = (max(16.,firing*(.83 if shifting else 1.)), exhaust*(1-wet)**1.54,
                       max(19.,firing*(2.32 if electric else .504)), intake*(1-wet)**1.65,
                       road*(.66 if cabin else 1.),self.volume*(.75 if cabin else .82))

    def stream(self):
        frames = yield b""
        while True:
            fraction = 1.-math.exp(-frames/(RATE*.05))
            current = self.previous+(np.array(self.params)-self.previous)*fraction
            i = np.arange(frames)
            output = np.zeros(frames)
            for clock,table in enumerate((self.exhaust,self.intake)):
                n = clock*2
                rate = PERIOD*current[n]/RATE
                phase = self.phase[clock]+i*rate
                left = phase.astype(np.int64)
                blend = phase-left
                output += (table[left % PERIOD]*(1.-blend)+table[(left+1) % PERIOD]*blend)*current[n+1]
                self.phase[clock] = (self.phase[clock]+frames*rate)%PERIOD
            bed = self.noise[(self.noise_cursor+i)%len(self.noise)]
            self.noise_cursor = (self.noise_cursor+frames)%len(self.noise)
            output += bed*current[4]
            self.previous = current
            frames = yield np.tanh(output*current[5]).astype(np.float32).tobytes()

    def close(self):
        with self.lock:
            self.closed = True
            device,self.device = self.device,None
        if device:
            device.close()
