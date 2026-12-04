const names=new Set(['daf-xf.glb.gz','zedone.glb.gz','superyacht.glb.gz','missouri.glb.gz']);
const active=new Map();

export function chooseAssetPack(files){
  active.clear();
  for(const file of files){
    if(names.has(file.name)&&file.webkitRelativePath?.replaceAll('\\','/').includes('/assets/imported/'))active.set(file.name,file);
  }
  return active.size;
}

export function assetFromPack(fileName){return active.get(fileName)??null;}
