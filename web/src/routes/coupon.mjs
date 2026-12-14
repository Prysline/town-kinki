// Preserve the original HTTP operation and snapshot order; authorization stays in server.mjs.
import {redeemEventCoupon} from "../coupon-redemption.mjs";

export function createCouponRoutes({db,couponCatalog,gameNow,snapshot,sendJson,HttpError}){
  function handleCouponRedeem(res,user,data){
      let result;
      try{
        result=redeemEventCoupon(db,user.id,couponCatalog,{
          sourceIndex:data.sourceIndex,originalName:data.originalName,
          requestId:data.requestId,now:gameNow()
        });
      }catch(error){throw new HttpError(400,error.message);}
      return sendJson(res,200,{...snapshot(user),couponResult:result});
  }
  return {handleCouponRedeem};
}
