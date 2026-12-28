import onnx,numpy as np,sys,os,gzip
from onnx import numpy_helper as nh,helper as h,TensorProto as TP
def shrink(src,dst,minsize=2048):
    m=onnx.load(src);g=m.graph;new=[];n8=0
    consumers={}
    for n in g.node:
        for k,i in enumerate(n.input):consumers.setdefault(i,[]).append((n,k))
    def quant(name,a):
        out=[];ct=consumers.get(name,[]);op=ct[0][0].op_type if ct else ''
        is16=a.dtype==np.float16;f=a.astype('f')
        if a.ndim<2:return None
        ax=0 if op=='Conv' else 1 if op=='ConvTranspose' else a.ndim-1
        red=tuple(i for i in range(a.ndim) if i!=ax)
        s=np.abs(f).max(red)/127;s[s==0]=1
        sh=[1]*a.ndim;sh[ax]=-1
        q=np.clip(np.round(f/s.reshape(sh)),-127,127).astype('i1')
        inits=[nh.from_array(q,name+'_q'),nh.from_array(s.astype('f'),name+'_s'),nh.from_array(np.zeros(len(s),'i1'),name+'_z')]
        o=name+'_f' if is16 else name
        nodes=[h.make_node('DequantizeLinear',[name+'_q',name+'_s',name+'_z'],[o],axis=ax)]
        if is16:nodes.append(h.make_node('Cast',[o],[name],to=TP.FLOAT16))
        return inits,nodes
    pre=[]
    keep=[]
    for i in g.initializer:
        r=None
        if i.data_type in(1,10) and np.prod(i.dims)>=minsize:r=quant(i.name,nh.to_array(i))
        if r:new+=r[0];pre+=r[1];n8+=1
        else:keep.append(i)
    nodes=[]
    for n in g.node:
        r=None
        if n.op_type=='Constant' and n.attribute[0].name=='value' and n.attribute[0].t.data_type in(1,10) and np.prod(n.attribute[0].t.dims)>=minsize:
            r=quant(n.output[0],nh.to_array(n.attribute[0].t))
        if r:new+=r[0];pre+=r[1];n8+=1
        else:nodes.append(n)
    names={i.name for i in new}
    inp=[i for i in g.input if i.name+'_q' not in names]
    del g.initializer[:];g.initializer.extend(keep+new);del g.node[:];g.node.extend(pre+nodes);del g.input[:];g.input.extend(inp)
    onnx.save(m,dst);b=open(dst,'rb').read();z=gzip.compress(b,9);open(dst+'.gz','wb').write(z)
    print(os.path.basename(dst),'tensors',n8,'raw',len(b),'gz',len(z))
if __name__=='__main__':
    # python shrink.py input.onnx models/name.onnx  ->  also writes models/name.onnx.gz, the file the build uses
    shrink(sys.argv[1],sys.argv[2])
