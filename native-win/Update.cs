using System;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net;
using System.Diagnostics;
using System.Security.Cryptography;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Text.RegularExpressions;
using System.Windows.Forms;
partial class Touring {
 const string VersionId="1.9.38";
 const string Repo="ayn2023-jpg/apex-motorworld";
 static readonly string Store=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"GrandTouringNative","versions");
 static readonly string Pointer=Path.Combine(Store,"active");
 static string Game(string v){return Path.Combine(Store,v,"GrandTouring.exe");}
 static bool Newer(string v){Version n;return Version.TryParse(v,out n)&&n>new Version(VersionId);}
 static bool Forward(){
  try{
   string v=File.ReadAllText(Pointer).Trim();
   if(Newer(v)&&File.Exists(Game(v))){
    var p=Process.Start(Game(v),"--active");
    return !p.WaitForExit(900);
   }
  }catch(Exception){}
  return false;
 }
 public class Asset {public string name{get;set;} public string digest{get;set;} public string browser_download_url{get;set;} public long size{get;set;}}
 public class Release {public string tag_name{get;set;} public Asset[] assets{get;set;} public bool draft{get;set;}}
 bool installing,checking;
 string status="Checking for updates";
 float progress;
 void Report(string message,float value){status=message;progress=value;Invalidate();}
 static string Hash(string path){
   using(var stream=File.OpenRead(path))using(var h=SHA256.Create())
    return "sha256:"+BitConverter.ToString(h.ComputeHash(stream)).Replace("-","").ToLowerInvariant();
 }
 static void Prepare(string file,Asset a,string version){
   if(new FileInfo(file).Length!=a.size||Hash(file)!=a.digest)throw new IOException("Download verification failed");
   string folder=Path.Combine(Store,version),temp=file+".unpacked";
   try{
    ZipFile.ExtractToDirectory(file,temp);
    foreach(var f in new[]{"GrandTouring.exe","GT-D3D11.exe","GT-D3D12.exe","Scripts/experience.js","assets/gt11.ico"})
     if(!File.Exists(Path.Combine(temp,f)))throw new IOException("Incomplete package");
    if(FileVersionInfo.GetVersionInfo(Path.Combine(temp,"GrandTouring.exe")).FileVersion!=version+".0")throw new IOException("Unexpected launcher version");
    if(Directory.Exists(folder))Directory.Move(folder,folder+".previous-"+Guid.NewGuid().ToString("N"));
    Directory.Move(temp,folder);
   }finally{if(Directory.Exists(temp))Directory.Delete(temp,true);}
 }
 async void CheckRelease(){
  if(checking||!Visible)return;
  checking=true;
  string file=null;
  try{
   ServicePointManager.SecurityProtocol=SecurityProtocolType.Tls12;
   using(var client=new WebClient()){
    client.Headers["User-Agent"]="GrandTouring/"+VersionId;
    var json=await client.DownloadStringTaskAsync("https://api.github.com/repos/"+Repo+"/releases?per_page=20");
    var releases=new JavaScriptSerializer().Deserialize<Release[]>(json);
    var candidate=(from r in releases where !r.draft
      let ver=Regex.Match(r.tag_name??"",@"^native-v(\d+\.\d+\.\d+)-preview$").Groups[1].Value
      where Newer(ver) from a in r.assets
      where a.name=="Grand-Touring-Windows-DX11-DX12.zip" && a.browser_download_url=="https://github.com/"+Repo+"/releases/download/"+r.tag_name+"/"+a.name && Regex.IsMatch(a.digest??"","^sha256:[0-9a-f]{64}$")
      orderby new Version(ver) descending select new {v=ver,a}).FirstOrDefault();
    if(candidate==null){Report("Up to date",0);return;}
    if(!Visible||IsDisposed)return;
    installing=true;
    Directory.CreateDirectory(Store);
    string v=candidate.v;
    file=Path.Combine(Store,Guid.NewGuid().ToString("N")+".zip");
    Report("Downloading "+v,.01f);
    int last=-1;
    client.DownloadProgressChanged+=(s,e)=>{
      int pct=(int)(100*e.BytesReceived/candidate.a.size);
      if(pct!=last){last=pct;Report("Downloading "+v+"    "+pct+"%",.85f*pct/100);}
    };
    await client.DownloadFileTaskAsync(new Uri(candidate.a.browser_download_url),file);
    Report("Verifying and unpacking "+v,.89f);
    await Task.Run(()=>Prepare(file,candidate.a,v));
    Save();Report("Starting "+v,.97f);
    string nonce=Guid.NewGuid().ToString("N"),ready=Path.Combine(Store,nonce);
    using(var p=Process.Start(Game(v),"--confirm "+nonce)){
     for(int i=0;i<200&&!p.HasExited&&!File.Exists(ready);i++)await Task.Delay(100);
     if(!File.Exists(ready)||File.ReadAllText(ready)!=v||p.HasExited)throw new IOException("New launcher failed to start");
     File.Delete(ready);
     string next=ready+".next";File.WriteAllText(next,v);
     if(File.Exists(Pointer))File.Replace(next,Pointer,null);else File.Move(next,Pointer);
    }
    Close();
   }
  }catch(Exception ex){
   Report(installing?"Update failed • current version kept":"Offline • check again later",0);
   try{Directory.CreateDirectory(Store);File.WriteAllText(Path.Combine(Store,"last-error.txt"),ex.ToString());}catch(IOException){}
  }finally{
   installing=false;checking=false;
   try{if(file!=null)File.Delete(file);}catch(IOException){}
  }
 }
}
