const {v4:uuid}=require('uuid'); const {signRefreshToken,hashToken}=require('./tokenService');
function expiryDate(days=7){return new Date(Date.now()+days*86400000);}
async function createSession(client,user,meta={},family=uuid()){const id=uuid();const token=signRefreshToken(user,id,family);await client.query(`INSERT INTO user_sessions(id,user_id,tenant_id,refresh_token_hash,token_family,expires_at,ip_address,user_agent) VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,[id,user.id,user.tenant_id,hashToken(token),family,expiryDate(Number(process.env.REFRESH_SESSION_DAYS||7)),meta.ip,meta.userAgent]);return {token,id,family};}
async function revokeFamily(client,family){await client.query('UPDATE user_sessions SET revoked_at=COALESCE(revoked_at,now()) WHERE token_family=$1',[family]);}
module.exports={createSession,revokeFamily};
