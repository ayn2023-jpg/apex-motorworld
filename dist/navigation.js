import { clamp } from './data.js';

export function projectMap(meta,point) {
  return {u:(point.x-meta.minX)/meta.width,v:(point.z-meta.minZ)/meta.depth};
}

export function isOnMap(meta,point) {
  const {u,v}=projectMap(meta,point);
  return u>=0&&u<=1&&v>=0&&v<=1;
}

export function mapBearing(from,to) {
  return (Math.round(Math.atan2(to.x-from.x,from.z-to.z)*180/Math.PI)+360)%360;
}

export function sameRunway(a,b) {
  const equal=(p,q)=>Math.hypot(p[0]-q[0],p[1]-q[1])<1;
  return !!a&&!!b&&((equal(a.a,b.a)&&equal(a.b,b.b))||(equal(a.a,b.b)&&equal(a.b,b.a)));
}

export function zoomMap(center,anchor,previousScale,nextScale) {
  const ratio=previousScale/nextScale;
  return {x:anchor.x+(center.x-anchor.x)*ratio,z:anchor.z+(center.z-anchor.z)*ratio};
}

export function boundMapCenter(meta,center,viewWidth,viewHeight,scale) {
  const xMargin=Math.min(meta.width/2,viewWidth/(2*scale));
  const zMargin=Math.min(meta.depth/2,viewHeight/(2*scale));
  return {
    x:clamp(center.x,meta.minX+xMargin,meta.minX+meta.width-xMargin),
    z:clamp(center.z,meta.minZ+zMargin,meta.minZ+meta.depth-zMargin),
  };
}

export function mapEdgePoint(dx,dz,halfWidth,halfHeight) {
  const ratio=Math.min(1,halfWidth/(Math.abs(dx)||1),halfHeight/(Math.abs(dz)||1));
  return {x:dx*ratio,y:dz*ratio,outside:ratio<1};
}
