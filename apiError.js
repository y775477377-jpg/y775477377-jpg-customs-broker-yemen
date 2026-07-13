class ApiError extends Error { constructor(status, code, message, details) { super(message); this.status=status; this.code=code; this.details=details; } }
function errorResponse(res, status, code, message, details) { return res.status(status).json({success:false,error:{code,message,...(details?{details}: {})}}); }
module.exports={ApiError,errorResponse};
