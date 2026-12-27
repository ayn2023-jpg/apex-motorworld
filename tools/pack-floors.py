"""Build a spatially sorted floor table from NYC Department of City Planning PLUTO."""
import csv,io,pathlib,struct,urllib.request,urllib.parse
out=pathlib.Path('dist/assets/manhattan/floors.bin')
rows=[]
for offset in range(0,1200000,50000):
 params={'$select':'xcoord,ycoord,numfloors','$where':'numfloors > 0 and numfloors < 200 and xcoord is not null and ycoord is not null','$order':'bbl, :id','$limit':50000,'$offset':offset}
 url='https://data.cityofnewyork.us/resource/64uk-42ks.csv?'+urllib.parse.urlencode(params)
 for retry in range(3):
  try:
   with urllib.request.urlopen(url,timeout=70) as f:data=list(csv.reader(io.TextIOWrapper(f,encoding='utf-8')))[1:]
   break
  except Exception:
   if retry==2:raise
 for x,y,n in data:
  x,z=round((int(x)-986000)*.3048),round((208000-int(y))*.3048)
  if max(abs(x),abs(z))<=32760:rows.append((x,z,max(1,int(float(n)))))
 print(offset,len(rows),flush=True)
 if len(data)<50000:break
assert len(rows)>700000
with out.open('wb') as f:
 for row in sorted(set(rows)):f.write(struct.pack('<hhB',*row))
