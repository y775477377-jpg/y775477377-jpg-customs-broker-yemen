const jwt=require('jsonwebtoken'); const crypto=require('crypto');
function signAccessToken(u){return jwt.sign({sub:u.id,tenant_id:u.tenant_id,is_super_admin:u.is_super_admin,role_id:u.role_id},process.env.JWT_ACCESS_SECRET,{expiresIn:process.env.JWT_ACCESS_EXPIRES_IN||'15m'});}
function signRefreshToken(u,sessionId,family){return jwt.sign({sub:u.id,tenant_id:u.tenant_id,sid:sessionId,family,type:'refresh'},process.env.JWT_REFRESH_SECRET,{expiresIn:process.env.JWT_REFRESH_EXPIRES_IN||'7d'});}
const verifyAccessToken=t=>jwt.verify(t,process.env.JWT_ACCESS_SECRET); const verifyRefreshToken=t=>jwt.verify(t,process.env.JWT_REFRESH_SECRET);
const hashToken=t=>crypto.createHash('sha256').update(t).digest('hex');
module.exports={signAccessToken,signRefreshToken,verifyAccessToken,verifyRefreshToken,hashToken};
