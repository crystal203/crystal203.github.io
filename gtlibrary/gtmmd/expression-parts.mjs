// Face textures may share a scanline between the eyes and an angled mouth.
export function expressionParts(tex){
  const {w,h,rgba}=tex,labels=new Uint8Array(w*h),occupied=new Uint16Array(h);
  for(let i=0;i<labels.length;i++)if(rgba[i*4+3])occupied[Math.floor(i/w)]++;
  let last=h-1;while(last>=0&&!occupied[last])last--;
  let gap=-1;
  for(let y=Math.floor(h/2);y<last;y++)if(!occupied[y])gap=y;
  if(gap>=0){
    for(let i=(gap+1)*w;i<labels.length;i++)if(rgba[4*i+3])labels[i]=3;
  }else if(last>=0){
    // Follow the small central cluster upwards from the lip. Colour proximity
    // stops a diagonally touching eyelash from being taken along with it.
    const bottom=[];
    for(let x=0;x<w;x++)if(rgba[4*(last*w+x)+3]&&Math.abs((x+.5)/w-.5)<.29)bottom.push(last*w+x);
    const margin=Math.max(1,Math.floor(bottom.length/2));
    const xMin=bottom.length?bottom[0]%w-margin:0,xMax=bottom.length?bottom.at(-1)%w+margin:0;
    const pending=bottom.slice();for(const i of bottom)labels[i]=3;
    for(let n=0;n<pending.length;n++){
      const p=pending[n],x=p%w,y=Math.floor(p/w);
      for(let j=Math.max(Math.floor(h*.6),y-1);j<=Math.min(last,y+1);j++)for(let i=Math.max(0,x-1);i<=Math.min(w-1,x+1);i++){
        const k=j*w+i;
        if(i<xMin||i>xMax||labels[k]||!rgba[k*4+3])continue;
        if(bottom.some(seed=>[0,1,2].every(c=>Math.abs(rgba[k*4+c]-rgba[seed*4+c])<40))){
          pending.push(k);labels[k]=3;
        }
      }
    }
  }
  const columns=new Uint16Array(w);
  for(let i=0;i<labels.length;i++)if(!labels[i]&&rgba[i*4+3])columns[i%w]++;
  let split=Math.floor(w/2);
  for(let x=Math.floor(w*.25);x<w*.75;x++)if(columns[x]<columns[split])split=x;
  for(let i=0;i<labels.length;i++)if(!labels[i]&&rgba[i*4+3])labels[i]=i%w<split?1:2;
  return {labels,columns,split};
}
