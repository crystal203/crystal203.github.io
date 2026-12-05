// Pixel-space correspondence on the assembled Hana head plates (35x26,
// 33x25). Columns pass through temples, eye corners, pupils and the mouth.
// Rows follow the crown, hair highlights, fringe, lids, irises, lip and chin.
// The silhouette and each eye have their own vertices on every relevant row.
const frontX=[0,4,8,10,12.5,15,17.5,20,22.5,25,28,32,35];
const sideHair=[0,3.5,7.2,9.7,12.3,14.7,17,19.2,21.4,24,27.1,30.5,33];
const sideEyes=[0,3.6,10.1,15.1,17.8,20,21.5,23,24.8,26.7,28.2,31.5,33];
const sideJaw=[0,4.2,10.6,14.6,16.8,18.9,20.5,22.4,24.2,26,28.3,31.3,33];
const flat=(n)=>frontX.map(()=>n);
const rows=[
  [flat(0),flat(0),sideHair],
  [flat(4),flat(3.6),sideHair],
  [flat(8.5),[8.5,8.2,8,7.7,7.8,8.2,8.8,8.3,8,8,8.7,8.2,8.2],sideHair],
  [[13,13.4,14.2,14,12.7,14.6,15.8,12.7,14.1,15.2,15,14,13],
   [13,13.7,14.5,14.4,12.2,13.4,14.5,12.9,13.5,14.8,14.1,14,13],sideEyes],
  [[16.3,16.3,17.1,16.9,17.2,17.6,17.7,17.6,17.2,16.9,17.1,16.3,16.3],
   [15.9,16.3,16.5,16,15.2,15.8,16.4,15.8,15.4,15.9,16.3,16,15.8],sideEyes],
  [flat(19.5),[18.7,18.5,18.8,18.2,17.6,18.1,18.2,17.9,17.5,18.1,18.5,18.4,18.5],sideEyes],
  [flat(21.5),[20.7,20.9,21,20.4,20,20.3,20.5,20.3,19.9,20,20.5,20.6,20.7],sideJaw],
  [flat(23.5),[22.8,23,23.1,22.4,22.1,21.9,21.5,21.9,22,22.2,22.8,23,22.8],sideJaw],
  [flat(26),flat(25),sideJaw]
];
export const frontHeadGrid={nx:frontX.length-1,ny:rows.length-1};
export function frontHeadUV(col,row,oblique,sign){
  const k=sign>0?col:frontX.length-1-col;
  const [fy,sy,sx]=rows[row];
  const u=oblique?sx[k]/33:frontX[k]/35;
  return [sign>0?u:1-u,oblique?sy[k]/25:fy[k]/26];
}
