"""Link unchanged vehicle physics sources into a headless embedded VM."""

import re

from py_mini_racer import MiniRacer

from engine.paths import ROOT

MODULES = ("data", "collisions", "economy", "tuning", "fleet", "autoland", "physics", "flight", "camera-rig")
IMPORTS = re.compile(r"^import\s+\{([^}]+)\}\s+from\s+['\"]\./([^.'\"]+)\.js(?:\?[^'\"]*)?['\"];\s*$",re.MULTILINE)
EXPORTS = re.compile(r"^export (?=(?:const|function|class|let)\s)",re.MULTILINE)
NAMES = re.compile(r"^export (?:const|function|class|let)\s+(\w+)",re.MULTILINE)


class Simulation:
    def __init__(self):
        self.vm=MiniRacer()
        self.vm.eval("const nativeModules = {};")
        for name in MODULES:
            src=(ROOT/"dist"/(name+".js")).read_text(encoding="utf-8")
            bound=IMPORTS.sub(lambda m: "const {"+m[1]+"}=nativeModules["+repr(m[2])+"];\n",src)
            exports=",".join(NAMES.findall(src))
            self.vm.eval(f"nativeModules[{name!r}]=(()=>{{\n{EXPORTS.sub('',bound)}\nreturn {{{exports}}};}})();")
        self.vm.eval("""const {cars}=nativeModules.data, {fleet}=nativeModules.fleet,
            {createVehicle}=nativeModules.physics, {createPlaneFlight}=nativeModules.flight,
            {tuneCar,factoryTune}=nativeModules.tuning;""")
        self.vm.eval((ROOT/"vehicles"/"native-course.js").read_text(encoding="utf-8"))
        self.catalog=self.vm.call("nativeCatalog")
        self.state={}

    def reset(self,kind,key,environment,airport,dimensions,tuning=None):
        self.state=self.vm.call("nativeStart",kind,key,environment,airport,dimensions,tuning)
        return self.state

    def step(self,environment,inputs,steps,wet=0.0,commands=None):
        self.state=self.vm.call("nativeStep",environment,inputs,steps,wet,commands or {})
        return self.state

    def close(self):
        self.vm.close()
