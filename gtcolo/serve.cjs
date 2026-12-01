// Runtime server: mounts the sibling native library without copying its assets.
const http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const root=__dirname,library=path.resolve(root,'../gtlibrary'),port=Number(process.argv[2]||8877);
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8','.png':'image/png','.webp':'image/webp','.jpg':'image/jpeg','.wasm':'application/wasm','.gz':'application/gzip','.atlas':'text/plain; charset=utf-8'};
function handler(req,res){
 if(!['GET','HEAD'].includes(req.method)){res.writeHead(405);res.end();return;}
 let pathname;try{pathname=decodeURIComponent(new URL(req.url,'http://localhost').pathname);}catch{res.writeHead(400);res.end();return;}
 const isLibrary=pathname.startsWith('/gtlibrary/'),base=isLibrary?library:root,rel=isLibrary?pathname.slice(11):pathname.slice(1),file=path.resolve(base,rel||'index.html');
 if(file!==base&&!file.startsWith(base+path.sep)){res.writeHead(403);res.end();return;}
 fs.stat(file,(error,stat)=>{if(error||!stat.isFile()){res.writeHead(404,{'Content-Type':'text/plain; charset=utf-8'});res.end('资源不存在：'+pathname);return;}res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream','Content-Length':stat.size,'Cache-Control':isLibrary?'public, max-age=3600':'no-cache','X-Content-Type-Options':'nosniff'});if(req.method==='HEAD')res.end();else fs.createReadStream(file).on('error',()=>res.destroy()).pipe(res);});
}
if(require.main===module){if(!fs.existsSync(library)){console.error('找不到相邻 GTLibrary：'+library);process.exitCode=1;}else http.createServer(handler).listen(port,'127.0.0.1',()=>console.log(`GTColo http://127.0.0.1:${port}（Ctrl+C 停止）`));}
module.exports={handler};
