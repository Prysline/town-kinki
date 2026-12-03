// Multi-player authenticated adapter. Server supplies stable actor, clock and rules.
import {familyOverview,writeFamilyProfile,familyInvite,acceptFamilyInvite,familyDate,breakFamilyRelation,nameFamilyChild,educateFamilyChild,feedFamilyChild,updateFamilyContact,rankFamilyWithReceipt} from "../social-family-store.mjs";
export function familyRead({db,rules,options,userId,params,now}){
 const filters=Object.fromEntries(Object.keys(options).filter(k=>params.has(k)).map(k=>[k,params.get(k)]));
 const raw=params.get("page")??"0";if(!/^\d+$/.test(raw))throw Error("無效媒合頁碼");
 return familyOverview(db,rules,options,userId,now,{filters,name:params.get("name")??"",page:Number(raw)});
}
export function familyWrite({db,rules,options,jobs,userId,data,now,today,couponTemplate}){
 if(!rules.enabled)throw Error("戀愛系統未啟用");
 if(!db.prepare("SELECT 1 FROM characters WHERE user_id=?").get(userId))throw Error("請先建立角色");
 const {action,requestId,kind,target,message,giftSourceLine,giftCoupon,inviteId,relationId,name,payment,cardSourceLine,childId,decline,key,amount,first,second,input}=data;
 const base={requestId,now,today};
 switch(action){
 case "register":case "delete-profile":return writeFamilyProfile(db,rules,options,userId,{...base,action:action==="register"?"register":"delete",input},jobs);
 case "invite":return familyInvite(db,rules,userId,{...base,kind,target,message,giftSourceLine,giftCoupon,couponTemplate});
 case "accept":return acceptFamilyInvite(db,rules,userId,{...base,inviteId,message,giftSourceLine,giftCoupon,couponTemplate});
 case "date":return familyDate(db,rules,userId,{...base,relationId,name,payment,cardSourceLine});
 case "break":return breakFamilyRelation(db,userId,{...base,relationId});
 case "name":return nameFamilyChild(db,userId,{...base,childId,name,decline,randomSex:rules.randomSex});
 case "educate":return educateFamilyChild(db,rules,userId,{...base,childId,key,amount,payment,cardSourceLine});
 case "feed":return feedFamilyChild(db,rules,userId,{...base,childId,name});
 case "contact":return updateFamilyContact(db,userId,{...base,childId,first,second});
 case "rank-couples":case "rank-children":return rankFamilyWithReceipt(db,rules,jobs,userId,{...base,kind:action==="rank-couples"?"couples":"children"});
 default:throw Error("無效家庭操作");
 }
}
