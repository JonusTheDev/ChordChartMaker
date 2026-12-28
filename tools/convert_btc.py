"""Own re-implementation of the BTC chord network. Reads only the numeric weights
(weights_only=True, so nothing in the checkpoint can execute) and writes ONNX."""
import sys, math, numpy as np, torch, torch.nn.functional as F
ck, out = sys.argv[1:3]
allowed=[(np._core.multiarray.scalar,"numpy.core.multiarray.scalar"),np.dtype,np.dtypes.Float64DType]
with torch.serialization.safe_globals(allowed):
    c=torch.load(ck,map_location='cpu',weights_only=True)
W=c['model']; print('mean',float(c['mean']),'std',float(c['std']),'tensors',len(W))
H=128;NH=4;T=108
def ln(x,p):
    m=x.mean(-1,keepdim=True); s=((x-m)**2).sum(-1,keepdim=True).div(H-1).sqrt()
    return W[p+'.gamma']*(x-m)/(s+1e-6)+W[p+'.beta']
class Net(torch.nn.Module):
    def __init__(s):
        super().__init__()
        inv=np.exp(np.arange(H//2)*-(math.log(1e4)/(H//2-1))); a=np.arange(T)[:,None]*inv[None]
        s.pos=torch.tensor(np.concatenate([np.sin(a),np.cos(a)],1)[None],dtype=torch.float32)
        up=torch.triu(torch.full((T,T),-1e9),1); s.masks={'attn_block':up,'backward_attn_block':up.T}
    def block(s,x,p,m):
        q=ln(x,p+'.layer_norm_mha'); a=p+'.multi_head_attention.'
        sp=lambda k:F.linear(q,W[a+k+'_linear.weight']).reshape(1,T,NH,H//NH).permute(0,2,1,3)
        w=torch.softmax(sp('query')*(H//NH)**-.5@sp('key').transpose(2,3)+m,-1)
        x=x+F.linear((w@sp('value')).permute(0,2,1,3).reshape(1,T,H),W[a+'output_linear.weight'])
        y=ln(x,p+'.layer_norm_ffn').transpose(1,2)
        for i in range(2):
            k=f'{p}.positionwise_convolution.layers.{i}.conv.'
            y=torch.relu(F.conv1d(y,W[k+'weight'],W[k+'bias'],padding=1))
        return x+y.transpose(1,2)
    def forward(s,x):
        x=F.linear(x,W['self_attn_layers.embedding_proj.weight'])+s.pos
        for l in range(8):
            p=f'self_attn_layers.self_attn_layers.{l}.'
            y=torch.cat([s.block(x,p+n,m) for n,m in s.masks.items()],2)
            x=F.linear(y,W[p+'linear.weight'],W[p+'linear.bias'])
        x=ln(x,'self_attn_layers.layer_norm')
        return torch.softmax(F.linear(x,W['output_layer.output_projection.weight'],W['output_layer.output_projection.bias']),-1)
n=Net().eval(); x=torch.randn(1,T,144)
with torch.no_grad():
    ref=n(x); torch.onnx.export(n,(x,),out,input_names=['features'],output_names=['probs'],opset_version=17,dynamo=False)
import onnxruntime as ort,os
o=ort.InferenceSession(out).run(None,{'features':x.numpy()})[0]
print('onnx vs torch max diff',abs(o-ref.numpy()).max(),'bytes',os.path.getsize(out))
