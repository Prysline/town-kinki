// A CDP navigation can return before the target document contains the form.
// Keep this predicate self-contained so the tested function is exactly what Chrome evaluates.
export function createFormReady(doc){
  const section=doc.querySelector("#create");
  if(!section||section.hidden)return false;
  const input=doc.querySelector("#create-form [name=name]");
  if(!input||input.disabled)return false;
  const {width,height}=input.getBoundingClientRect();
  // Do not require a valid name before filling. The original real click checks the submit button.
  return width>0&&height>0&&Boolean(doc.querySelector("#create-submit"));
}
export const CREATE_FORM_READY_EXPRESSION="("+createFormReady.toString()+")(document)";
