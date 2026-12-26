import{c as d,_ as l,a1 as u}from"./boot-DVVmzHNL.js";/**
 * @license lucide-react v0.460.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const i=d("Grid3x3",[["rect",{width:"18",height:"18",x:"3",y:"3",rx:"2",key:"afitv7"}],["path",{d:"M3 9h18",key:"1pudct"}],["path",{d:"M3 15h18",key:"5xshup"}],["path",{d:"M9 3v18",key:"fh3hqa"}],["path",{d:"M15 3v18",key:"14nvp0"}]]),h=new Map;function b(n,s,c,o="relative"){const t=`/fields/${n}/scene-thumb/${encodeURIComponent(s)}/${c}.png?v=3${o==="absolute"?"&mode=absolute":""}`;let e=h.get(t);return e||(e=fetch(`${l}/api/v1${t}`,{headers:u()}).then(async a=>{if(!a.ok)throw new Error(String(a.status));let r=null;try{r=JSON.parse(a.headers.get("X-Corners")??"null")}catch{r=null}return{url:URL.createObjectURL(await a.blob()),corners:r}}),e.catch(()=>h.delete(t)),h.set(t,e)),e}export{i as G,b as l};
