// A checkout reads only sibling files. Pages omits large asset directories,
// so the published site resolves those paths through this repository's pin.
const LIB=new URL('../gtlibrary/',document.baseURI).href;
const publishedSite=location.hostname==='crystal203.github.io';
function sourcesFor(url){
  return publishedSite&&url.startsWith(LIB)?GTDelivery.urls(url):[url];
}
function loadPicture(url,onSource){
  const image=new Image(),sources=sourcesFor(url);
  function next(){
    if(!sources.length)return;
    image.src=sources.shift();
    if(onSource)onSource(image.src);
  }
  image.addEventListener('error',next);
  next();
  return image;
}
const sheetImages={};
for(const sheet of Object.keys(GT.sizes)){
  sheetImages[sheet]=loadPicture(LIB+'gtatlas/assets/'+sheet+'.png',src=>{
    document.documentElement.style.setProperty('--sheet-'+sheet,'url("'+src+'")');
  });
}
