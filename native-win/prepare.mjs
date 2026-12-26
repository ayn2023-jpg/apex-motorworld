import fs from 'node:fs';
import path from 'node:path';
import {gunzipSync} from 'node:zlib';
import {cars} from '../dist/data.js';
const [mode,root]=process.argv.slice(2);
if(mode==='host'){
 const cmake=path.join(root,'Apps/Playground/CMakeLists.txt');
 fs.writeFileSync(cmake,fs.readFileSync(cmake,'utf8').replace('/SUBSYSTEM:CONSOLE /ENTRY:wWinMainCRTStartup','/SUBSYSTEM:WINDOWS /ENTRY:wWinMainCRTStartup'));
 const dir=path.join(root,'Apps/Playground/Win32');
 const file=path.join(dir,'App.cpp');
 let cpp=fs.readFileSync(file,'utf8');
 const inject=(match,code)=>{
   if(!cpp.includes(match)) throw Error('Upstream Win32 entry changed: '+match);
   cpp=cpp.replace(match,code);
 };
 inject('Playground::QueueOptions(*g_runtime, options);',`Playground::QueueOptions(*g_runtime, options);
        g_runtime->RunOnJsThread([hWnd](Napi::Env env) {
            wchar_t session[256]{};
            auto count=GetEnvironmentVariableW(L"GT_SESSION",session,256);
            if(count>0 && count<256)
                env.Global().Set("gtConfig",Napi::String::New(env,reinterpret_cast<const char16_t*>(session),count));
            env.Global().Set("gtKey", Napi::Function::New(env, [hWnd](const Napi::CallbackInfo& info) {
                int key = info[0].As<Napi::Number>().Int32Value();
                return Napi::Boolean::New(info.Env(), GetForegroundWindow()==hWnd && (GetAsyncKeyState(key)&0x8000)!=0);
            }));
            env.Global().Set("gtCaption", Napi::Function::New(env, [hWnd](const Napi::CallbackInfo& info) {
                auto value=info[0].As<Napi::String>().Utf16Value();
                SendMessageTimeoutW(hWnd,WM_SETTEXT,0,reinterpret_cast<LPARAM>(value.c_str()),SMTO_ABORTIFHUNG | SMTO_BLOCK,200,nullptr);
            }));
        }, true);`);
 inject("if (wParam == 'R')","if (wParam == VK_ESCAPE) { PostMessageW(hWnd,WM_CLOSE,0,0); } else if (wParam == VK_F5)");
 inject('LoadStringW(hInstance, IDS_APP_TITLE, szTitle, MAX_LOADSTRING);','wcscpy_s(szTitle, L"Grand Touring 1:1");');
 inject('runtimeOptions.enableDebugger = !options.Headless;', 'runtimeOptions.enableDebugger = false;');
 fs.writeFileSync(file,cpp);
 for(const ico of ['App.ico','small.ico']) fs.copyFileSync('dist/assets/gt11.ico',path.join(dir,ico));
}else if(mode==='pack'){
 fs.mkdirSync(path.join(root,'assets'),{recursive:true});
 fs.copyFileSync('native-win/props.gz',path.join(root,'assets/props.gz'));
 fs.cpSync('native-win/blocks',path.join(root,'assets/blocks'),{recursive:true});
 fs.cpSync('native-win/materials',path.join(root,'assets/materials'),{recursive:true});
 const dir=path.join(root,'assets/cars');
 fs.mkdirSync(dir,{recursive:true});
 fs.cpSync('dist/assets',path.join(root,'assets'),{recursive:true,filter:p=>!(/cars[\\/].+\.glb\.(gz|json|part\d+)$/.test(p))});
 for(const {model,commercial} of cars){
   if(commercial)continue;
   const base='dist/assets/cars/'+model+'.glb';
   let bytes;
   if(fs.existsSync(base+'.gz')) bytes=gunzipSync(fs.readFileSync(base+'.gz'));
   else{
     const meta=JSON.parse(fs.readFileSync(base+'.json'));
     bytes=Buffer.concat(meta.parts.map(p=>fs.readFileSync('dist/assets/cars/'+p.name)));
     if(bytes.length!==meta.size)throw Error(base);
   }
   if(bytes.toString('ascii',0,4)!=='glTF'||bytes.readUInt32LE(8)!==bytes.length)throw Error(base);
   fs.writeFileSync(path.join(dir,model+'.glb'),bytes);
 }
 console.log('Packaged original fleet and map assets');
}else throw Error('Expected host or pack');

