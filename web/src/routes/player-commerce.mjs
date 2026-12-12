// Existing authenticated POST dispatcher owns path selection, body and bath guards.
// Domain functions retain their existing transactions, receipts, balances and inventory.
export function createPlayerCommerceRoutes({db,setPlayerStorePrice,buyPlayerStore,configurePlayerShop,buyWholesale,returnWholesale,wholesaleCatalog,publicTownMap,GAME_TIMEZONE,calendarDay,gameNow,snapshot,sendJson,HttpError}){
  function handlePlayerStore(path,res,user,data){
    let result;
    try{
      if(path==="/api/shop/price")
        result=setPlayerStorePrice(db,user.id,{
          houseId:data.houseId,sku:data.sku,price:data.price
        });
      else result=buyPlayerStore(db,user.id,{
        houseId:data.houseId,sku:data.sku,quantity:data.quantity,
        payment:data.payment,cardSourceLine:data.cardSourceLine,
        requestId:data.requestId,now:gameNow()
      });
    }catch(error){throw new HttpError(400,error.message);}
    return sendJson(res,200,{...snapshot(user),playerStoreResult:result});
  }
  function handleWholesale(path,res,user,data){
    const now=gameNow();
    let result;
    try{
      if(path==="/api/shop/config"){
        result=configurePlayerShop(db,user.id,data.houseId,{
          category:data.category,title:data.title,confirmClear:data.confirmClear===true
        },now);
      }else{
        const opts={
          houseId:data.houseId,sku:data.sku,quantity:data.quantity,
          requestId:data.requestId,now,
          hasBuilding:(symbol,townId)=>{
            const map=publicTownMap(db,townId,false);
            return map.configured&&map.cells.some(cell=>cell.key===symbol);
          }
        };
        result=path==="/api/wholesale/buy"?
          buyWholesale(db,user.id,wholesaleCatalog,{
            ...opts,day:calendarDay(now,GAME_TIMEZONE)
          }):
          returnWholesale(db,user.id,{...opts,quantity:data.quantity??0});
      }
    }catch(error){throw new HttpError(400,error.message);}
    return sendJson(res,200,{...snapshot(user),wholesaleResult:result});
  }
  return {handlePlayerStore,handleWholesale};
}
