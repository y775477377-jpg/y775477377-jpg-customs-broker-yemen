function getSubscriptionState(tenant, now=new Date()) { if (!tenant) return 'MISSING'; if (tenant.status==='suspended') return 'SUSPENDED'; if (tenant.status==='expired') return 'EXPIRED'; if (!tenant.subscription_end || new Date(tenant.subscription_end)<=now) return 'EXPIRED'; return 'ACTIVE'; }
module.exports={getSubscriptionState};
