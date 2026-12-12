// Private mailbox HTTP handlers. Authentication, dispatch, errors and snapshot authority remain in server.
import {sendPrivateMail,deletePrivateMailboxEntry} from "../private-mail.mjs";

export function createMailboxRoutes({db,gameNow,snapshot,sendJson,HttpError}){
  function handleMailSend(res,user,data){
      let result;
      try{
        result=sendPrivateMail(db,user.id,{
          recipientName:data.recipientName,message:data.message,
          requestId:data.requestId,now:gameNow(),kpointAmount:data.kpointAmount
        });
      }catch(error){throw new HttpError(400,error.message);}
      return sendJson(res,200,{...snapshot(user),mailResult:result});
  }

  function handleMailDelete(res,user,data){
      let result;
      try{result=deletePrivateMailboxEntry(db,user.id,data.mailId);}
      catch(error){throw new HttpError(400,error.message);}
      return sendJson(res,200,{...snapshot(user),mailResult:result});
  }
  return {handleMailSend,handleMailDelete};
}
