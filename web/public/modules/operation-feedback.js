// One controller owns inline feedback, capture listeners and modal return focus.
export function createOperationFeedback({document,el,text}){
  let feedbackOrigin=null;
  let inlineFeedback=null;
  let resultReturnFocus=null;
  function clearInlineFeedback(){
    if(inlineFeedback?.isConnected)inlineFeedback.remove();
    inlineFeedback=null;
  }
  function rememberFeedbackOrigin(event){
    if(event.target.closest("#result-dialog"))return;
    const target=event.type==="submit"?(event.submitter||event.target):
      event.type==="change"?event.target:
      event.target.closest("button,a,[role=button]");
    if(!target)return;
    feedbackOrigin=target;
    // A login field's native change can fire between pointerdown and pointerup
    // when the password loses focus. Removing the preceding rejection note
    // then shrinks the mobile page and can move the submit button off the pointer.
    // Keep that login feedback until the next explicit click/submit instead.
    if(event.type==="change"&&target.closest("#login-form")&&
        inlineFeedback?.previousElementSibling===target.closest("#login-form"))return;
    // U5b.3: a native change while leaving a bank input can occur inside
    // the next pointer gesture, even when the old feedback belongs to a
    // different bank form above the intended button. Keep its layout until
    // the explicit click/submit; do not change any bank validation or action.
    if(event.type==="change"&&target.closest("#bank-panel")&&
        inlineFeedback?.closest("#bank-panel"))return;
    clearInlineFeedback();
  }
  document.addEventListener("click",rememberFeedbackOrigin,true);
  document.addEventListener("submit",rememberFeedbackOrigin,true);
  document.addEventListener("change",rememberFeedbackOrigin,true);
  function showInlineFeedback(message,error,source){
    const origin=source||feedbackOrigin;
    if(!origin?.isConnected||origin.closest("[hidden]"))return false;
    const form=origin.closest("form");
    const tile=origin.closest(".training-tile");
    const section=origin.closest(".solo-time-panel");
    const anchor=form||tile||section||origin;
    clearInlineFeedback();
    const note=document.createElement("p");
    note.className="operation-feedback"+(error?" error":"");
    note.setAttribute("role",error?"alert":"status");
    note.textContent=String(message);
    if(tile&&!form || section&&!form)anchor.append(note);
    else anchor.insertAdjacentElement("afterend",note);
    inlineFeedback=note;
    // 只捲動到附近的提示，不把整個長頁面跳回頂端。
    note.scrollIntoView({block:"nearest",behavior:"auto"});
    return true;
  }
  function showResultDialog(message,title,error){
    const dialog=el("result-dialog");
    clearInlineFeedback();
    dialog.classList.toggle("error",error);
    dialog.setAttribute("role",error?"alertdialog":"dialog");
    text("result-dialog-title",title);
    text("result-dialog-message",String(message));
    if(!dialog.open){
      resultReturnFocus=feedbackOrigin?.isConnected?feedbackOrigin:document.activeElement;
      dialog.showModal();
    }
  }
  el("result-dialog-close").addEventListener("click",()=>el("result-dialog").close());
  el("result-dialog").addEventListener("close",()=>{
    if(resultReturnFocus?.isConnected&&!resultReturnFocus.disabled)
      resultReturnFocus.focus({preventScroll:true});
    resultReturnFocus=null;
  });
  return {showInlineFeedback,showResultDialog};
}
