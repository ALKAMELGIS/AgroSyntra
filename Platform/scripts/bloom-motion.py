"""Run: python3 Platform/scripts/bloom-motion.py  (needs numpy, opencv-python, pillow, scipy).
Bloom motion assets: the branch without its flowers (inpainted), each flower as a sprite, and the flowers' places.
Same flower places for the dark photo (bloom.webp) and the light cut-out (bloom-l.webp)."""
import json, sys
import numpy as np, cv2
from PIL import Image
from scipy import ndimage
import os
ROOT=os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
S=os.path.join(ROOT,'Frontend/site/public/story/'); O=S
dark=np.array(Image.open(S+'bloom.webp').convert('RGB'))
light=np.array(Image.open(S+'bloom-l.webp').convert('RGBA'))
im=dark.astype(float); r,g,b=im[...,0],im[...,1],im[...,2]
mx=im.max(-1); mn=im.min(-1); sat=(mx-mn)/(mx+1e-6); L=im.mean(-1)
m=((L>150)&(sat<0.35))|((b>r+15)&(b>g+10)&(L>70))|((r>g+25)&(b>g+5)&(L>80))|((r>140)&(g>120)&(b<r-50)&(L>110))
m=ndimage.binary_opening(m,iterations=1)
lab,n=ndimage.label(ndimage.binary_closing(m,iterations=2))
flowers=[]
for i,sl in enumerate(ndimage.find_objects(lab),1):
    comp=lab[sl]==i; a=comp.sum(); h=sl[0].stop-sl[0].start; w=sl[1].stop-sl[1].start
    if not 25<=a<=2500: continue
    if a/(h*w)<0.33 or max(h,w)/max(1,min(h,w))>2.4: continue   # bark highlights are long streaks, flowers are round
    cy,cx=ndimage.center_of_mass(lab==i)
    col=im[lab==i].mean(0)
    flowers.append(dict(i=i,cx=float(cx),cy=float(cy),r=float(max(h,w)/2),col=[int(c) for c in col]))
print('flowers',len(flowers))
fm=np.isin(lab,[f['i'] for f in flowers])
hole=ndimage.binary_dilation(fm,iterations=4).astype(np.uint8)*255
bare_d=cv2.inpaint(dark,hole,7,cv2.INPAINT_TELEA)
rgb_l=np.ascontiguousarray(light[...,:3]); al_l=np.ascontiguousarray(light[...,3])
bare_l=np.dstack([cv2.inpaint(rgb_l,hole,7,cv2.INPAINT_TELEA),cv2.inpaint(al_l,hole,7,cv2.INPAINT_TELEA)])
Image.fromarray(bare_d).save(O+'bloom-bare.webp',quality=86)
Image.fromarray(bare_l,'RGBA').save(O+'bloom-l-bare.webp',quality=86)
# sprites: the flower and a little around it, soft edge; packed in rows
def sprite_alpha(f):
    one=(lab==f['i'])
    return ndimage.gaussian_filter(ndimage.binary_dilation(one,iterations=2).astype(float),1.0)
pad=6; atlasW=1024; x=y=rowh=0; rects=[]
crops=[]
for f in flowers:
    R=int(f['r'])+pad; x0=max(0,int(f['cx'])-R); y0=max(0,int(f['cy'])-R); x1=min(1400,int(f['cx'])+R+1); y1=min(791,int(f['cy'])+R+1)
    w,h=x1-x0,y1-y0
    if x+w>atlasW: x=0; y+=rowh+2; rowh=0
    rects.append((x,y,w,h,x0,y0)); x+=w+2; rowh=max(rowh,h)
H=y+rowh
for name,src,isl in (('bloom-flowers',dark,False),('bloom-l-flowers',light,True)):
    atlas=np.zeros((H,atlasW,4),np.uint8)
    for f,(ax,ay,w,h,x0,y0) in zip(flowers,rects):
        a=sprite_alpha(f)[y0:y0+h,x0:x0+w]
        crop=src[y0:y0+h,x0:x0+w]
        rgb=crop[...,:3]; al=a*(crop[...,3]/255 if isl else 1)
        atlas[ay:ay+h,ax:ax+w,:3]=rgb; atlas[ay:ay+h,ax:ax+w,3]=(al*255).astype(np.uint8)
    Image.fromarray(atlas,'RGBA').save(O+name+'.webp',quality=90)
meta=dict(w=1400,h=791,flowers=[dict(x=round(f['cx'],1),y=round(f['cy'],1),r=round(f['r'],1),c=f['col'],s=[ax,ay,w,h],o=[x0,y0]) for f,(ax,ay,w,h,x0,y0) in zip(flowers,rects)])
json.dump(meta,open(O+'bloom-flowers.json','w'),separators=(',',':'))
# the sign-in page uses the light cut-out in both themes
import shutil
A=os.path.join(ROOT,'Frontend/public/auth/')
for n in ('bloom-l-bare.webp','bloom-l-flowers.webp','bloom-flowers.json'): shutil.copy(O+n,A+n)
