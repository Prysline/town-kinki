export function createTownPreviewRoute({db,TOWNS,publicTownMap,sendJson,HttpError}) {
  return function handleTownPreview(url,res) {
      const param=url.searchParams.get("townId");
      if(param!==null&&!/^[0-3]$/.test(param))
        throw new HttpError(400,"不存在的城鎮");
      const townId=param===null?0:Number(param);
      const map=publicTownMap(db,townId,false);
      // 未登入只取得允許的顯示欄位：不含 raw、調色盤、私人角色資料。
      return sendJson(res,200,{
        towns:TOWNS.map(({id,name})=>({id,name})),
        map:{
          townId,configured:map.configured,background:map.background,
          cells:map.cells.map(({index,row,column,label,image,category})=>({
            index,row,column,label:category==="unknown"?"未識別的街區符號":label,
            image,category
          }))
        }
      });
  };
}
