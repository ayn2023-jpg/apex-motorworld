using System;
using System.IO;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Diagnostics;
using System.Linq;
using System.Windows.Forms;
using System.Collections.Generic;

[assembly:System.Reflection.AssemblyFileVersion("1.9.38.0")]
partial class Touring : Form {
 [System.Runtime.InteropServices.DllImport("user32.dll",CharSet=System.Runtime.InteropServices.CharSet.Unicode)]
 static extern IntPtr SendMessageTimeout(IntPtr h,uint msg,IntPtr w,IntPtr l,uint flags,uint ms,out IntPtr result);
 void Brand(Process p){
  var watch=new System.Windows.Forms.Timer{Interval=600};
  IntPtr last=IntPtr.Zero;
  watch.Tick+=(o,e)=>{
   try{
    if(p.HasExited){watch.Dispose();return;}
    p.Refresh();var h=p.MainWindowHandle;
    if(h==IntPtr.Zero||h==last)return;
    IntPtr result;
    if(SendMessageTimeout(h,128,new IntPtr(1),Icon.Handle,2,250,out result)!=IntPtr.Zero &&
       SendMessageTimeout(h,128,IntPtr.Zero,Icon.Handle,2,250,out result)!=IntPtr.Zero)last=h;
   }catch(InvalidOperationException){watch.Dispose();}
  };
  watch.Start();
 }
 static Color C(string v){return ColorTranslator.FromHtml("#"+v);}
 static Color mint=C("85E2D0"),white=C("F2F6FA"),sub=C("B0C4D6"),panel=C("172330"),border=C("304151");
 string[][] cars,places;
 int page=0,car=0,place=0,api=0,weather=0,res=1,traffic=2,blood=0,group=0;
 string[] names={"Drive","Garage","Settings"},moods={"Dynamic","Clear","Overcast"},sizes={"720","1080","1440","Native"},levels={"off","light","normal","busy"};
 List<Tuple<Rectangle,Action>> hits=new List<Tuple<Rectangle,Action>>();
 Image hero;
 string profile=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"GrandTouringNative","profile.txt");
 float sx,sy;
 static string[][] Read(string f){return File.ReadAllLines(f).Select(l=>l.Split('|')).ToArray();}
 public Touring(){
  Text="GT 1:1   |   Harbor   1.9.38";Icon=new Icon("assets/gt11.ico",48,48);ShowIcon=true;ShowInTaskbar=true;DoubleBuffered=true;
  ClientSize=new Size(1240,740);MinimumSize=new Size(970,620);StartPosition=FormStartPosition.CenterScreen;
  BackColor=C("0D141D");ResizeRedraw=true;KeyPreview=true;
  places=Read("places.txt");cars=Read("cars.txt");hero=Image.FromFile("assets/nyc-launcher.jpg");
  try{
   var n=File.ReadAllText(profile).Split('|').Select(int.Parse).ToArray();
   if((n.Length==6||n.Length==7)&&n.Min()>=0&&n[0]<cars.Length&&n[1]<places.Length&&n[2]<2&&n[3]<3&&n[4]<4&&n[5]<4){
    car=n[0];place=n[1];api=n[2];weather=n[3];res=n[4];traffic=n[5];blood=n.Length==7&&n[6]==1?1:0;group=car/9;
   }
  }catch(IOException){}catch(FormatException){}catch(OverflowException){}
  FormClosing+=(s,e)=>Save();
 }
 void Save(){
  try{Directory.CreateDirectory(Path.GetDirectoryName(profile));File.WriteAllText(profile,string.Join("|",car,place,api,weather,res,traffic,blood));}
  catch(Exception e){MessageBox.Show("Cannot save the driver profile. "+e.Message);}
 }
 void Play(){
  if(installing)return;
  Save();
  try{
   var p=new Process();p.StartInfo=new ProcessStartInfo(api==0?"GT-D3D11.exe":"GT-D3D12.exe"){UseShellExecute=false,WorkingDirectory=Environment.CurrentDirectory};
   p.StartInfo.EnvironmentVariables["GT_SESSION"]=string.Join("|",places[place][0],places[place][1],car,levels[traffic],moods[weather],sizes[res],blood);
   p.EnableRaisingEvents=true;
   p.Exited+=(s,e)=>BeginInvoke(new Action(()=>{Show();Activate();if(p.ExitCode!=0)MessageBox.Show("The game closed unexpectedly. Try the other DirectX setting or a different destination.");p.Dispose();}));
   if(p.Start()){Brand(p);Hide();}
  }catch(Exception e){Show();MessageBox.Show(e.Message);}
 }
 void Box(Graphics g,Rectangle r,Color c,int d=9){
  using(var b=new SolidBrush(c))using(var path=new GraphicsPath()){
   path.AddArc(r.Left,r.Top,d,d,180,90);path.AddArc(r.Right-d,r.Top,d,d,270,90);path.AddArc(r.Right-d,r.Bottom-d,d,d,0,90);path.AddArc(r.Left,r.Bottom-d,d,d,90,90);path.CloseFigure();g.FillPath(b,path);
  }
 }
 void Label(Graphics g,string text,int x,int y,int size,Color color,int width=850,bool bold=false){
  using(var b=new SolidBrush(color))using(var f=new Font("Segoe UI",size,bold?FontStyle.Bold:FontStyle.Regular,GraphicsUnit.Pixel))
  using(var format=new StringFormat{Trimming=StringTrimming.EllipsisCharacter,FormatFlags=StringFormatFlags.NoWrap})
   g.DrawString(text,f,b,new RectangleF(x,y,width,size*2),format);
 }
 void Button(Graphics g,string text,int x,int y,int width,int h,Action act,bool active=false,bool primary=false){
  var rect=new Rectangle(x,y,width,h);hits.Add(Tuple.Create(rect,act));
  Box(g,rect,primary?mint:active?C("194047"):C("213040"),12);
  Label(g,text,x+14,y+(h-23)/2,16,primary?C("0B2025"):active?mint:white,width-22,true);
 }
 void Choose(Graphics g,string title,string value,int y,Action act){
  Label(g,title,978,y,15,sub);Button(g,value+"    ▾",978,y+24,256,45,act);
 }
 void Pick(string[] values,Action<int> select){
  var menu=new ContextMenuStrip{ShowImageMargin=false,BackColor=panel,ForeColor=white};
  for(int i=0;i<values.Length;i++){int j=i;menu.Items.Add(values[i],null,(s,e)=>{select(j);Invalidate();});}
  menu.Closed+=(s,e)=>BeginInvoke(new Action(menu.Dispose));
  menu.Show(Cursor.Position);
 }
 void PickRegion(string kind){place=Array.FindIndex(places,v=>v[0]==kind);}
 protected override void OnMouseClick(MouseEventArgs e){
  foreach(var h in hits)if(h.Item1.Contains((int)(e.X/sx),(int)(e.Y/sy))){h.Item2();Invalidate();return;}
 }
 protected override void OnMouseMove(MouseEventArgs e){Cursor=hits.Any(h=>h.Item1.Contains((int)(e.X/sx),(int)(e.Y/sy)))?Cursors.Hand:Cursors.Default;}
 protected override void OnKeyDown(KeyEventArgs e){
  if(e.KeyCode==Keys.Escape)page=0;
  if(e.KeyCode==Keys.Enter&&page==0)Play();
  if(e.KeyCode==Keys.F11)WindowState=WindowState==FormWindowState.Maximized?FormWindowState.Normal:FormWindowState.Maximized;
  Invalidate();
 }
 protected override void OnPaint(PaintEventArgs e){
  var g=e.Graphics;hits.Clear();sx=ClientSize.Width/1280f;sy=ClientSize.Height/760f;if(sx<=0||sy<=0)return;
  g.ScaleTransform(sx,sy);g.SmoothingMode=SmoothingMode.AntiAlias;g.InterpolationMode=InterpolationMode.HighQualityBicubic;
  g.TextRenderingHint=System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;
  if(installing){
   g.DrawImage(hero,new Rectangle(0,0,1280,760));
   using(var shade=new SolidBrush(Color.FromArgb(185,5,14,24)))g.FillRectangle(shade,0,0,1280,760);
   Box(g,new Rectangle(256,245,768,270),panel,18);
   g.DrawIcon(Icon,new Rectangle(308,294,58,58));
   Label(g,"GRAND TOURING    /    UPDATE",390,305,24,mint,570,true);
   Label(g,status,310,386,21,white,640,true);
   Box(g,new Rectangle(310,445,658,10),border,4);
   Box(g,new Rectangle(310,445,Math.Max(10,(int)(658*progress)),10),mint,4);return;
  }
  Label(g,status,555,27,15,mint,460,true);
  Box(g,new Rectangle(0,0,174,760),C("091019"));
  g.DrawIcon(Icon,new Rectangle(13,17,39,39));Label(g,"HARBOR   /   1.9.38",18,59,13,mint,150,true);Label(g,"GT 1:1",60,22,26,white,112,true);
  for(int i=0;i<3;i++){int j=i;Button(g,names[i],10,88+54*i,154,46,()=>page=j,i==page);}
  Button(g,"Check updates",10,590,154,44,CheckRelease);
  Button(g,"Controls",10,646,154,44,()=>MessageBox.Show("J   Punch     K   Kick     F   Walk / board     E   Interact     PgUp / Dn   Rooms\nWASD or arrows   Drive\nSpace   Handbrake      P   Park\nR   Reset      C   Camera\nN   Next car      T   Circuit\nG   Fly / return to car in World or Japan\nW/S   Throttle      Arrows   Pitch and roll\nA/D   Rudder      L   Gear      F/V   Flaps\nEsc   Return to launcher","GT 1:1 controls"));
  Label(g,"●  Local profile",19,708,15,mint);
  Label(g,names[page],204,24,21,white,300,true);
  Label(g,"WINDOWS    /    DIRECTX "+(11+api),1038,29,14,sub,224,true);
  using(var pen=new Pen(border))g.DrawLine(pen,174,74,1280,74);
  string[] c=cars[car];
  if(page==0){
   var r=new Rectangle(204,104,730,446);g.DrawImage(hero,r);
   using(var shade=new LinearGradientBrush(r,Color.FromArgb(20,5,12,20),Color.FromArgb(235,5,12,20),90))g.FillRectangle(shade,r);
   Label(g,"O P E N   W O R L D",236,316,15,mint,500,true);
   Label(g,places[place][0]=="track"?"CIRCUITS":places[place][0].ToUpperInvariant(),227,337,74,white,675,true);
   Label(g,places[place][2],236,447,22,white,643,true);
   Label(g,places[place][0]=="world"&&place>2?"Live map   /   Internet required   /   OpenFreeMap · OpenStreetMap contributors":"Installed map   /   Available offline",236,489,15,sub,670);
   Box(g,new Rectangle(954,104,304,446),panel,22);
   Label(g,"SESSION SETUP",978,128,20,white,260,true);
   Choose(g,"Destination",places[place][2],184,()=>Pick(places.Select(v=>v[2]).ToArray(),i=>place=i));
   Label(g,"Vehicle",978,278,15,sub);Label(g,c[0],978,302,17,white,165,true);
   Button(g,"Change",1145,285,91,44,()=>{page=1;group=car/9;});
   Label(g,"Weather",978,356,14,sub);Label(g,moods[weather],978,378,17,white,130,true);
   Label(g,"Resolution",1114,356,14,sub);Label(g,sizes[res]+(res==3?"":"p"),1114,378,17,white,116,true);
   Button(g,"▶     START DRIVING",978,475,256,52,Play,false,true);
   Label(g,"WORLDS",204,583,21,white,500,true);
   Button(g,"WORLD    /    NYC + Live atlas",204,631,333,66,()=>PickRegion("world"),places[place][0]=="world");
   Button(g,"JAPAN    /    Seven regions",556,631,334,66,()=>PickRegion("japan"),places[place][0]=="japan");
   Button(g,"CIRCUITS    /    Three tracks",909,631,349,66,()=>PickRegion("track"),places[place][0]=="track");
   Label(g,"C    Camera      •      G    Flight      •      Esc    Session menu",205,721,14,sub);
  }else if(page==1){
   Label(g,"YOUR FLEET   /   "+cars.Length,204,106,19,mint,460,true);
   for(int i=0;i<9&&group*9+i<cars.Length;i++){
    int j=group*9+i,x=204+(i%3)*355,y=165+(i/3)*141;
    Button(g,cars[j][0],x,y,337,62,()=>car=j,j==car);
    Label(g,cars[j][1],x+8,y+69,16,sub,320);
    Label(g,cars[j][2]+" HP    /    "+cars[j][3]+" kg",x+8,y+93,15,j==car?mint:white,320,true);
   }
   Button(g,"‹  Previous",205,619,138,46,()=>group=(group+2)%3);
   Button(g,"Next  ›",355,619,122,46,()=>group=(group+1)%3);
   Label(g,(group+1)+" / 3",499,631,16,sub);
   Button(g,"Select   /   "+c[0],820,619,432,50,()=>page=0,false,true);
  }else{
   Label(g,"GRAPHICS & SIMULATION",204,114,24,mint,740,true);
   var options=new[]{new[]{"DirectX 11","DirectX 12"},sizes,moods,levels,new[]{"Off","On"}};
   var index=new[]{api,res,weather,traffic,blood};
   for(int i=0;i<5;i++){
    int j=i,y=180+i*78;Label(g,new[]{"Graphics API","Resolution cap","Weather","World traffic","Blood effects"}[i],204,y,20,white,360,true);
    Button(g,options[i][index[i]]+"    ▾",672,y-9,438,53,()=>Pick(options[j],v=>{if(j==0)api=v;if(j==1)res=v;if(j==2)weather=v;if(j==3)traffic=v;if(j==4)blood=v;}));
   }
   Label(g,"Changes apply the next time you start driving.",205,586,16,sub);
   Button(g,"Save and return",675,580,435,50,()=>{Save();page=0;},false,true);
  }
 }
 [STAThread]static void Main(string[] args){
  Environment.CurrentDirectory=AppDomain.CurrentDomain.BaseDirectory;Application.EnableVisualStyles();
  if(args.Length>0&&args[0]=="--check"){
   using(var app=new Touring())using(var img=new Bitmap(1240,740)){
    for(app.page=0;app.page<3;app.page++){app.DrawToBitmap(img,app.ClientRectangle);img.Save("check-"+app.page+".png");}
   }return;
  }
  if(args.Length==0&&Forward())return;
  var appForm=new Touring();
  appForm.Shown+=(s,e)=>{
    if(args.Length==2&&args[0]=="--confirm"&&System.Text.RegularExpressions.Regex.IsMatch(args[1],"^[0-9a-f]{32}$")){
      Directory.CreateDirectory(Store);File.WriteAllText(Path.Combine(Store,args[1]),VersionId);appForm.Report("Updated to "+VersionId,0);
    }else appForm.CheckRelease();
  };
  Application.Run(appForm);
 }
}
