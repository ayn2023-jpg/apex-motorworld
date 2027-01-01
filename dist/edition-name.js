'use strict';
// Shared by the desktop launcher and the Windows release job.
globalThis.gtEditionName = version => {
  const [major,minor,patch] = version.split('.').map(Number);
  if (major===1 && minor===10 && patch<24) return 'Hudson';
  const names = ['Liberty','Tribeca','SoHo','Astoria','Gramercy','Chelsea','Broadway','Flatiron',
    'Prospect','Bedford','Bowery','Lexington','Midtown','Harlem','Parkside','Greenwich'];
  const index=(patch+minor*17+major*31-225);
  const city=names[((index%names.length)+names.length)%names.length];
  return index>=names.length ? city+' '+(1+Math.floor(index/names.length)) : city;
};
