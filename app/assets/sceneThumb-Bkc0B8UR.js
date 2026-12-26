import{c as l,_ as u,a1 as d}from"./boot-Ff0cUH2R.js";/**
 * @license lucide-react v0.460.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const i=l("Warehouse",[["path",{d:"M22 8.35V20a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8.35A2 2 0 0 1 3.26 6.5l8-3.2a2 2 0 0 1 1.48 0l8 3.2A2 2 0 0 1 22 8.35Z",key:"gksnxg"}],["path",{d:"M6 18h12",key:"9pbo8z"}],["path",{d:"M6 14h12",key:"4cwo0f"}],["rect",{width:"12",height:"12",x:"6",y:"10",key:"apd30q"}]]),o=new Map;function b(r,n,h,c="relative"){const t=`/fields/${r}/scene-thumb/${encodeURIComponent(n)}/${h}.png?v=3${c==="absolute"?"&mode=absolute":""}`;let e=o.get(t);return e||(e=fetch(`${u}/api/v1${t}`,{headers:d()}).then(async a=>{if(!a.ok)throw new Error(String(a.status));let s=null;try{s=JSON.parse(a.headers.get("X-Corners")??"null")}catch{s=null}return{url:URL.createObjectURL(await a.blob()),corners:s}}),e.catch(()=>o.delete(t)),o.set(t,e)),e}export{i as W,b as l};
