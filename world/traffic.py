"""Lane paths and signal phases shared by mapped geometry and local traffic."""

from dataclasses import dataclass
import math

import numpy as np

YELLOW = (0.91, 0.43, 0.025)
RED = (0.81, 0.035, 0.018)
GREEN = (0.032, 0.71, 0.14)


@dataclass
class Lane:
    points: np.ndarray
    distance: np.ndarray
    speed: float
    signal: tuple | None = None

    def at(self, along):
        side = min(len(self.points)-2, max(0, np.searchsorted(self.distance,along,side="right")-1))
        a,b = self.points[side:side+2]
        amount = np.clip((along-self.distance[side])/(self.distance[side+1]-self.distance[side]),0.,1.)
        point = a+(b-a)*amount
        yaw = math.atan2(b[0]-a[0],b[2]-a[2])
        pitch = -math.atan2(b[1]-a[1],math.hypot(b[0]-a[0],b[2]-a[2]))
        return point,yaw,pitch


def signal_phase(signal, moment):
    axis, delay = signal
    t = (moment + delay + axis * 15.) % 30.
    return "green" if t < 11.5 else "yellow" if t < 14.0 else "red"


def create_lanes(roads, height, origin):
    intersections = {}
    for path,width,speed,major,bridge,profile in roads:
        if bridge:
            continue
        for point,next_point in ((path[-1],path[-2]),(path[0],path[1])):
            key = tuple(np.rint(point / 2.5).astype(int))
            v = point - next_point
            intersections.setdefault(key,[]).append((major,abs(v[0])>abs(v[1])))
    lanes = []
    fixtures = []
    for path,width,speed,major,bridge,profile in roads:
        for forward in (True,False):
            line = path if forward else path[::-1]
            elevations = profile if forward else profile[::-1]
            segments = np.diff(line,axis=0)
            distance = np.linalg.norm(segments,axis=1)
            direction = segments / distance[:,None]
            corner = np.vstack((direction[0], direction[:-1]+direction[1:], direction[-1]))
            corner /= np.maximum(np.linalg.norm(corner,axis=1)[:,None], 1e-6)
            right = corner[:,[1,0]] * (1,-1)
            center = line+right*width*.24
            ground = [height(*q) if y is None else y for q,y in zip(center,elevations)]
            points = np.column_stack((center[:,0],np.asarray(ground)+.055,center[:,1]))
            key = tuple(np.rint(line[-1]/2.5).astype(int))
            junction = intersections.get(key,())
            signal = None
            if not bridge and major and len(junction)>=3 and len({axis for _,axis in junction})==2:
                axis = int(abs(direction[-1,0])>abs(direction[-1,1]))
                coordinate = line[-1]+origin[[0,2]]
                delay = int(coordinate[0]*73+coordinate[1]*37) % 30
                signal = (axis,delay)
                end = line[-1]-direction[-1]*4.0
                curb = right[-1]*(width*.5+.72)
                fixtures.append((end,curb,direction[-1],signal))
            lanes.append(Lane(points+origin,np.insert(np.cumsum(distance),0,0.),speed,signal))
    return lanes,fixtures


@dataclass
class TrafficCar:
    lane: Lane
    along: float
    speed: float
    color: tuple

    def step(self, dt, lead, moment):
        stop = self.lane.distance[-1]-7.
        gap = lead-self.along-4.5
        if self.lane.signal is not None and signal_phase(self.lane.signal,moment) != "green" and self.along < stop:
            gap = min(gap,stop-self.along)
        target = min(self.lane.speed,math.sqrt(5.5 * max(0.,gap)))
        self.speed += float(np.clip(target-self.speed,-4.2*dt,2.1*dt))
        self.along += max(0.,self.speed)*dt


class Traffic:
    COLORS = ((.73,.80,.86,1.),(.12,.18,.28,1.),(.69,.10,.056,1.),(.19,.29,.22,1.))

    def __init__(self):
        self.cars = []
        self.cooldown = 0.

    def update(self, dt, moment, position, lanes):
        self.cooldown -= dt
        if self.cooldown <= 0:
            self.cooldown = 1.15
            self.cars = [c for c in self.cars if c.along < c.lane.distance[-1] - 1.
                         and np.linalg.norm(c.lane.at(c.along)[0]-position) < 190.]
            if len(self.cars) < 9:
                occupied = {id(c.lane) for c in self.cars}
                candidates = [(lane,float(lane.distance[-1] * .18)) for lane in lanes
                              if 40 < lane.distance[-1] and id(lane) not in occupied]
                nearby = [(np.linalg.norm(lane.at(s)[0]-position),lane,s)
                          for lane,s in candidates if np.linalg.norm(lane.points[0]-position) < 230.]
                valid = [item for item in nearby if 65. < item[0] < 150.]
                if valid:
                    _, lane, along = min(valid,key=lambda item:abs(item[0]-104))
                    color = self.COLORS[len(self.cars)%len(self.COLORS)]
                    self.cars.append(TrafficCar(lane,along,lane.speed*.78,color))
        leaders = {}
        for car in sorted(self.cars,key=lambda car:car.along,reverse=True):
            key = id(car.lane)
            car.step(dt,leaders.get(key,math.inf),moment)
            leaders[key] = car.along
