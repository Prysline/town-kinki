// Authenticated adapter only; server supplies actor and game clock, never client fields.
import { extraBuildingQuote,enterpriseOverview,buildExtraEnterprise,remodelExtraEnterprise,mutateEnterprise,resaleOverview,mutateResale,manufacturingOverview,previewManufacturing,produceManufacturing } from "../enterprise-store.mjs";
export function enterpriseRead({db,rules,catalog,jobs,userId,path,params,resaleRules,now,today}){
 if(path==="/api/enterprise/quote")return extraBuildingQuote(db,rules,catalog,userId,{kind:params.get("kind"),image:params.get("image")});
 if(path==="/api/enterprise/manufacture")return manufacturingOverview(db,userId,Number(params.get("houseId")),today);
 if(path==="/api/enterprise/resale")return resaleOverview(db,resaleRules,userId,Number(params.get("houseId")),now);
 if(path==="/api/enterprise/overview")return enterpriseOverview(db,rules,jobs,userId,Number(params.get("houseId")));
 throw Error("無效企業操作");
}
export function enterpriseWrite({db,rules,catalog,jobs,userId,path,data,now,today,resaleRules}){
 const {houseId,image,kind,row,column,payment,cardSourceLine,requestId,action,indices,stat,amount,board,body,status,seq,targetId}=data;
 const common={requestId,now,today};
 if(path==="/api/enterprise/manufacture"){
  if(action==="preview")return previewManufacturing(db,userId,houseId,data.input,today);
  if(action==="produce")return produceManufacturing(db,userId,{...common,houseId,input:data.input,signature:data.signature});
  throw Error("無效製造操作");
 }
 if(path==="/api/enterprise/resale")return mutateResale(db,resaleRules,userId,{...common,houseId,action,itemId:data.itemId,listingId:data.listingId,price:data.price,payment,cardSourceLine});
 if(path==="/api/enterprise/build")return buildExtraEnterprise(db,rules,catalog,userId,{...common,kind,image,row,column,payment,cardSourceLine});
 if(path==="/api/enterprise/remodel")return remodelExtraEnterprise(db,rules,catalog,userId,{...common,houseId,image});
 if(path==="/api/enterprise/action")return mutateEnterprise(db,rules,jobs,userId,{...common,houseId,action,indices,stat,amount,payment,cardSourceLine,board,body,status,seq,targetId});
 throw Error("無效企業操作");
}
