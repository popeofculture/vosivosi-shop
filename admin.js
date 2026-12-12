import{createClient}from"https://esm.sh/@supabase/supabase-js@2";
(()=>{"use strict";
const cfg=window.VOSI_CONFIG,$=id=>document.getElementById(id),login=$("adminLoginPanel"),workspace=$("adminWorkspace"),authMsg=$("adminAuthMessage"),adminMsg=$("adminMessage"),payoutMsg=$("adminPayoutMessage"),reviewMsg=$("productReviewMessage"),platformMsg=$("platformMessage");
if(!cfg?.supabaseUrl||!cfg?.supabasePublishableKey){$("adminLoginButton").disabled=true;authMsg.textContent="Administration is temporarily unavailable.";return;}
const db=createClient(cfg.supabaseUrl,cfg.supabasePublishableKey,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
let platformProducts=[],categories=[];
function msg(el,v,e=false){el.textContent=v;el.classList.toggle("is-error",e);}
function el(tag,cls,txt){const n=document.createElement(tag);if(cls)n.className=cls;if(txt!==undefined)n.textContent=txt;return n;}
function slugify(v){return v.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g,"").replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,145)||"product";}
function money(v){return "K"+Number(v||0).toLocaleString("en-ZM",{minimumFractionDigits:2,maximumFractionDigits:2});}
async function loadOrders(){
const list=$("adminOrderList");list.replaceChildren(el("p","admin-muted","Loading customer orders…"));
const{data,error}=await db.rpc("vosivosi_admin_list_orders",{p_status:$("adminOrderFilter").value});
if(error){list.replaceChildren();msg($("adminOrderMessage"),"Orders could not be loaded: "+error.message,true);return;}
list.replaceChildren();msg($("adminOrderMessage"),"");
if(!data?.length){list.append(el("p","admin-muted","No orders match this filter."));return;}
(data||[]).forEach(o=>{
 const card=el("article","admin-seller");
 const title=el("h3","",o.order_number+" · "+money(o.amount));
 const meta=el("p","admin-meta",o.customer_name+" · "+o.customer_email+" · "+o.customer_phone+" · "+new Date(o.created_at).toLocaleString());
 const status=el("p","admin-meta","Order: "+o.status+" · Payment: "+o.payment_status+" · Delivery quote: "+o.delivery_quote_status);
 const address=o.delivery_address_snapshot||{};
 const addressLine=[address.recipient_name,address.phone,address.address_line1,address.address_line2,address.city,address.province,"Zambia"].filter(Boolean).join(", ");
 const delivery=el("p","admin-meta","Deliver to: "+(addressLine||"No address snapshot"));
 const itemList=el("div","admin-meta");
 (o.items||[]).forEach(item=>itemList.append(el("p","admin-meta",
   item.product_name+" × "+item.quantity+" · "+money(item.line_total)+" · "+item.seller_name)));
 const fulfilments=el("div","admin-meta");
 if(o.seller_fulfilments?.length){
   o.seller_fulfilments.forEach(x=>{
     const kind=x.fulfilment_type==="platform"?"VOSIVOSI fulfilment ":"Seller fulfilment ";
     fulfilments.append(el("p","admin-meta",
       kind+x.order_number+" · "+x.seller_name+" · "+x.status+" · payment "+x.payment_status));
     if(x.fulfilment_type==="platform"&&x.payment_status==="paid"&&["confirmed","processing","shipped"].includes(x.status)){
       const next=x.status==="confirmed"?"processing":x.status==="processing"?"shipped":"delivered";
       const label=next==="processing"?"Start VOSIVOSI fulfilment":next==="shipped"?"Mark VOSIVOSI order dispatched":"Mark VOSIVOSI order delivered";
       const action=el("button","admin-approve",label);action.type="button";
       action.addEventListener("click",async()=>{
         let tracking=null;
         if(next==="shipped"){tracking=prompt("Enter the courier or delivery tracking reference:");if(!tracking?.trim())return;}
         action.disabled=true;
         const{error:fulfilmentError}=await db.rpc("vosivosi_admin_update_platform_fulfilment",{
           p_fulfilment_id:x.id,p_new_status:next,p_tracking_reference:tracking,p_note:null
         });
         if(fulfilmentError){msg($("adminOrderMessage"),fulfilmentError.message,true);action.disabled=false;return;}
         msg($("adminOrderMessage"),"VOSIVOSI fulfilment status updated.");
         await loadOrders();
       });
       const actionWrap=el("div","admin-actions");actionWrap.append(action);fulfilments.append(actionWrap);
     }
   });
 }else{
   fulfilments.append(el("p","admin-muted","No seller or platform fulfilment has been generated for this order."));
 }
 card.append(title,meta,status,delivery,itemList,fulfilments);
 if(o.delivery_quote_status==="accepted"){
   card.append(el("p","admin-meta","Delivery fee: "+money(o.delivery_fee)+" · Order total: "+money(Number(o.amount)+Number(o.delivery_fee))));
 }else if(o.delivery_quote_status==="quoted"){
   card.append(el("p","admin-meta","Delivery quote issued: "+money(o.delivery_fee)+" · Awaiting buyer acceptance."));
 }
 if(o.status==="pending"&&o.payment_status==="unpaid"&&o.delivery_quote_status==="pending"){
   const form=el("div","admin-form");
   const feeLabel=el("label","","Delivery fee (ZMW)");
   const fee=document.createElement("input");fee.type="number";fee.min="0";fee.max="100000";fee.step="0.01";fee.value="0.00";fee.required=true;
   feeLabel.append(fee);
   const noteLabel=el("label","","Delivery quote explanation");
   const note=document.createElement("textarea");note.rows=2;note.maxLength=1000;note.placeholder="Coverage, courier or collection details. Explain the quote.";note.required=true;
   noteLabel.append(note);
   const actions=el("div","admin-actions wide");
   const issue=el("button","admin-approve","Issue delivery quote");issue.type="button";
   issue.addEventListener("click",async()=>{
     const amount=Number(fee.value),explanation=note.value.trim();
     if(!Number.isFinite(amount)||amount<0||amount>100000||explanation.length<3){
       msg($("adminOrderMessage"),"Enter a valid delivery fee and explain the delivery arrangement.",true);return;
     }
     issue.disabled=true;
     const{error:quoteError}=await db.rpc("vosivosi_admin_set_delivery_quote",{
       p_order_id:o.id,p_delivery_fee:amount,p_note:explanation
     });
     if(quoteError){msg($("adminOrderMessage"),quoteError.message,true);issue.disabled=false;return;}
     msg($("adminOrderMessage"),"Delivery quote issued for "+o.order_number+". The buyer can review it in their account.");
     await loadOrders();
   });
   actions.append(issue);form.append(feeLabel,noteLabel,actions);card.append(form);
 }
 list.append(card);
});
}
async function load(){const{data,error}=await db.rpc("vosivosi_admin_list_sellers",{p_status:"pending"});if(error){workspace.hidden=true;login.hidden=false;msg(authMsg,"This account is not authorised to access administration.",true);return false;}login.hidden=true;workspace.hidden=false;renderSellers(data||[]);await Promise.all([loadPayouts(),loadCategories(),loadProductReviews(),loadProductAudit(),loadOrders()]);await loadPlatformProducts();await loadPlatformMovements();return true;}
function renderSellers(sellers){const list=$("adminSellerList");list.replaceChildren();if(!sellers.length){list.append(el("p","admin-muted","There are no pending seller applications."));return;}sellers.forEach(s=>{const card=el("article","admin-seller"),title=el("h3","",s.business_name||"Seller application"),meta=el("p","admin-meta",[s.seller_type==="business"?"Registered business":"Individual",s.city||"Location not supplied",s.contact_email||"No email supplied",s.phone||"No phone supplied"].join(" · ")),desc=el("p","admin-meta",s.description||"No product description supplied."),notes=document.createElement("textarea");notes.rows=2;notes.maxLength=1000;notes.placeholder="Review note (required when rejecting)";const actions=el("div","admin-actions");["approved","rejected"].forEach(decision=>{const b=el("button",decision==="approved"?"admin-approve":"admin-reject",decision==="approved"?"Approve seller":"Reject");b.type="button";b.addEventListener("click",async()=>{if(decision==="rejected"&&!notes.value.trim()){msg(adminMsg,"Add a reason before rejecting an application.",true);return;}b.disabled=true;const{error}=await db.rpc("vosivosi_admin_review_seller",{p_seller_id:s.id,p_decision:decision,p_notes:notes.value.trim()||null});if(error){msg(adminMsg,error.message,true);b.disabled=false;return;}msg(adminMsg,"Application "+decision+". The audit event was recorded.");await load();});actions.append(b);});card.append(title,meta,desc,notes,actions);list.append(card);});}
async function loadPayouts(){const list=$("adminPayoutList");list.replaceChildren(el("p","admin-muted","Loading payout requests…"));const{data,error}=await db.rpc("vosivosi_admin_list_payouts",{p_status:"all"});if(error){list.replaceChildren();msg(payoutMsg,error.message,true);return;}list.replaceChildren();const pending=(data||[]).filter(p=>["pending","approved"].includes(p.status));if(!pending.length){list.append(el("p","admin-muted","There are no pending or approved payout requests."));return;}pending.forEach(p=>{const card=el("article","admin-seller"),title=el("h3","",money(p.amount)+" · "+p.payout_method.replaceAll("_"," ")),meta=el("p","admin-meta","Seller "+p.seller_id+" · "+p.status+" · "+new Date(p.requested_at).toLocaleString()),account=el("p","admin-meta","Payee: "+p.account_name+" · Destination: "+p.account_identifier),note=el("p","admin-meta",p.seller_note||"No seller note."),adminNote=document.createElement("textarea");adminNote.rows=2;adminNote.maxLength=1000;adminNote.placeholder="Admin note (required when rejecting)";const actions=el("div","admin-actions");(p.status==="pending"?["approved","rejected"]:["paid"]).forEach(decision=>{const b=el("button",decision==="rejected"?"admin-reject":"admin-approve",decision==="approved"?"Approve payout":decision==="paid"?"Mark paid":"Reject payout");b.type="button";b.addEventListener("click",async()=>{if(decision==="rejected"&&!adminNote.value.trim()){msg(payoutMsg,"A reason is required when rejecting a payout.",true);return;}b.disabled=true;const{error}=await db.rpc("vosivosi_admin_review_payout",{p_request_id:p.id,p_decision:decision,p_notes:adminNote.value.trim()||null});if(error){msg(payoutMsg,error.message,true);b.disabled=false;return;}msg(payoutMsg,"Payout "+decision+". Audit history updated.");await loadPayouts();});actions.append(b);});card.append(title,meta,account,note,adminNote,actions);list.append(card);});}
async function loadCategories(){const{data,error}=await db.from("categories").select("id,name").eq("is_active",true).order("sort_order").order("name");if(error){msg(platformMsg,"Categories could not be loaded: "+error.message,true);return;}categories=data||[];const select=$("platformCategory");select.replaceChildren(new Option("Choose category",""));categories.forEach(c=>select.add(new Option(c.name,c.id)));}
async function loadProductReviews(){const status=$("productReviewFilter").value;const{data,error}=await db.rpc("vosivosi_admin_list_product_reviews",{p_status:status});const list=$("productReviewList");list.replaceChildren();if(error){msg(reviewMsg,error.message,true);return;}msg(reviewMsg,(data||[]).length+" product record(s) in this view.");if(!data?.length){list.append(el("p","admin-muted","No products match this review filter."));return;}data.forEach(p=>{const card=el("article","admin-product"),head=el("div","admin-product-head"),img=document.createElement("img");img.alt=p.name+" product photo";img.src=p.image_urls?.[0]||"";if(!p.image_urls?.[0])img.hidden=true;const info=el("div","admin-product-info");info.append(el("h3","",p.name),el("p","admin-meta",(p.owner_type==="platform"?"Vosivosi Official Store":p.seller_name||"Seller")+" · "+(p.category_name||"Uncategorised")+" · "+p.status),el("p","admin-meta",money(p.price)+" · stock "+p.stock_quantity+" · "+(p.sku||"No SKU")),el("p","admin-meta",p.description||"No description supplied."));head.append(img,info);card.append(head);const note=document.createElement("textarea");note.rows=2;note.maxLength=1000;note.placeholder="Review note (required for rejection or changes requested)";const actions=el("div","admin-actions");let decisions=[];if(["pending_review","changes_requested"].includes(p.status))decisions=[["approved","Approve"],["changes_requested","Request changes"],["rejected","Reject"]];else if(p.status==="active")decisions=[["suspended","Suspend listing"],["archived","Archive listing"]];else if(p.status==="suspended")decisions=[["reinstated","Reinstate listing"],["archived","Archive listing"]];decisions.forEach(([decision,label])=>{const b=el("button",["rejected","changes_requested","suspended","archived"].includes(decision)?"admin-reject":"admin-approve",label);b.type="button";b.addEventListener("click",async()=>{if(["rejected","changes_requested","suspended"].includes(decision)&&!note.value.trim()){msg(reviewMsg,"Add a clear reason before rejecting or requesting changes.",true);return;}b.disabled=true;const{error}=await db.rpc("vosivosi_admin_review_product",{p_product_id:p.id,p_decision:decision,p_notes:note.value.trim()||null});if(error){msg(reviewMsg,error.message,true);b.disabled=false;return;}msg(reviewMsg,"Product review saved: "+decision+".");await Promise.all([loadProductReviews(),loadProductAudit()]);});actions.append(b);});card.append(note,actions);list.append(card);});}
async function loadProductAudit(){const wrap=$("productReviewAudit");wrap.replaceChildren();const{data,error}=await db.from("product_review_events").select("product_id,event_type,previous_status,new_status,notes,created_at").order("created_at",{ascending:false}).limit(30);if(error){wrap.append(el("p","admin-muted","Audit history unavailable: "+error.message));return;}if(!data?.length){wrap.append(el("p","admin-muted","Product review decisions and submissions will be recorded here."));return;}data.forEach(e=>{const item=el("article","admin-seller");item.append(el("strong","",e.event_type.replaceAll("_"," ")+" · "+e.new_status),el("p","admin-meta","Product "+e.product_id+" · "+new Date(e.created_at).toLocaleString()),el("p","admin-meta",e.notes||"No review note."));wrap.append(item);});}
async function uploadPlatformImage(file){if(!["image/jpeg","image/png","image/webp"].includes(file.type)||file.size>5242880)throw new Error("Choose JPG, PNG or WebP photos no larger than 5 MB each.");const ext=file.type==="image/png"?"png":file.type==="image/webp"?"webp":"jpg",path="platform/"+crypto.randomUUID()+"."+ext;const{error}=await db.storage.from("product-images").upload(path,file,{contentType:file.type,upsert:false});if(error)throw error;return db.storage.from("product-images").getPublicUrl(path).data.publicUrl;}
function clearPlatformForm(){ $("platformProductForm").reset();$("platformProductId").value="";$("platformImages").value="";$("platformStatus").value="draft";$("platformMovementReason").value="stock_received"; }
function editPlatformProduct(p){$("platformProductId").value=p.id;$("platformName").value=p.name;$("platformSku").value=p.sku||"";$("platformCategory").value=p.category_id||"";$("platformStatus").value=p.status;$("platformCost").value=p.cost_price;$("platformPrice").value=p.price;$("platformStock").value=p.stock_quantity;$("platformDescription").value=p.description||"";$("platformImages").value="";$("platformMovementReason").value="stock_received";$("platformStockNote").value="";window.scrollTo({top:$("platformProductForm").getBoundingClientRect().top+window.scrollY-20,behavior:"smooth"});msg(platformMsg,"Editing "+p.name+". Existing photos will be kept unless new photos are added.");}
async function loadPlatformProducts(){const{data,error}=await db.rpc("vosivosi_admin_list_platform_products");const list=$("platformProductList");list.replaceChildren();if(error){msg(platformMsg,error.message,true);return;}platformProducts=data||[];if(!platformProducts.length){list.append(el("p","admin-muted","No Vosivosi-owned products yet. Add your first product above."));return;}platformProducts.forEach(p=>{const card=el("article","admin-product"),head=el("div","admin-product-head"),img=document.createElement("img");img.alt=p.name;img.src=p.image_urls?.[0]||"";if(!p.image_urls?.[0])img.hidden=true;const info=el("div","admin-product-info"),margin=Number(p.price)-Number(p.cost_price);info.append(el("h3","",p.name),el("p","admin-meta",(p.category_name||"Uncategorised")+" · "+p.status+" · stock "+p.stock_quantity),el("p","admin-meta","Buying cost "+money(p.cost_price)+" · Selling price "+money(p.price)+" · Gross margin "+money(margin)),el("p","admin-meta",p.sku||"No SKU"));head.append(img,info);const actions=el("div","admin-actions"),edit=el("button","admin-approve","Edit product / stock");edit.type="button";edit.addEventListener("click",()=>editPlatformProduct(p));actions.append(edit);card.append(head,actions);list.append(card);});}
async function loadPlatformMovements(){const{data,error}=await db.from("platform_inventory_movements").select("product_id,quantity_change,previous_quantity,new_quantity,reason,note,created_at").order("created_at",{ascending:false}).limit(50);const wrap=$("platformMovementList");wrap.replaceChildren();if(error){wrap.append(el("p","admin-muted","Stock history could not be loaded: "+error.message));return;}if(!data?.length){wrap.append(el("p","admin-muted","Stock receipts and adjustments will appear here."));return;}const table=el("table","admin-stock-table"),thead=el("thead"),row=el("tr");["Date","Product","Change","Previous","New","Reason","Note"].forEach(x=>row.append(el("th","",x)));thead.append(row);const tbody=el("tbody");data.forEach(m=>{const p=platformProducts.find(x=>x.id===m.product_id),tr=el("tr");[new Date(m.created_at).toLocaleString(),p?.name||m.product_id,m.quantity_change>0?"+"+m.quantity_change:String(m.quantity_change),String(m.previous_quantity),String(m.new_quantity),m.reason.replaceAll("_"," "),m.note||"—"].forEach(v=>tr.append(el("td","",v)));tbody.append(tr);});table.append(thead,tbody);wrap.append(table);}
$("platformProductForm").addEventListener("submit",async e=>{e.preventDefault();const b=$("platformSave");b.disabled=true;msg(platformMsg,"Saving Vosivosi product…");try{const id=$("platformProductId").value,existing=platformProducts.find(p=>p.id===id),files=[...$("platformImages").files];let images=existing?.image_urls||[];if(images.length+files.length>8)throw new Error("A product can have up to 8 photos.");for(const file of files)images.push(await uploadPlatformImage(file));const name=$("platformName").value.trim();const args={p_product_id:id||null,p_name:name,p_slug:existing?.slug||slugify(name)+"-"+crypto.randomUUID().slice(0,6),p_description:$("platformDescription").value.trim()||null,p_category_id:$("platformCategory").value||null,p_price:Number($("platformPrice").value),p_cost_price:Number($("platformCost").value),p_stock_quantity:Number($("platformStock").value),p_image_urls:images,p_sku:$("platformSku").value.trim()||null,p_status:$("platformStatus").value,p_movement_reason:existing? $("platformMovementReason").value:"initial_stock",p_note:$("platformStockNote").value.trim()||null};if(!name||!Number.isFinite(args.p_price)||args.p_price<=0||!Number.isFinite(args.p_cost_price)||args.p_cost_price<0||!Number.isInteger(args.p_stock_quantity)||args.p_stock_quantity<0)throw new Error("Check the product name, buying cost, selling price and whole-number stock quantity.");const{data,error}=await db.rpc("vosivosi_admin_save_platform_product",args);if(error)throw error;msg(platformMsg,"Vosivosi product saved. Product reference: "+data);clearPlatformForm();await Promise.all([loadPlatformProducts(),loadPlatformMovements()]);}catch(err){msg(platformMsg,err.message||"The product could not be saved.",true);}finally{b.disabled=false;}});
$("platformClear").addEventListener("click",clearPlatformForm);
$("platformRefresh").addEventListener("click",async()=>{await Promise.all([loadPlatformProducts(),loadPlatformMovements()]);});
$("productReviewRefresh").addEventListener("click",loadProductReviews);$("productReviewFilter").addEventListener("change",loadProductReviews);
$("adminAuthForm").addEventListener("submit",async e=>{e.preventDefault();const b=$("adminLoginButton");b.disabled=true;msg(authMsg,"Signing in…");const{error}=await db.auth.signInWithPassword({email:$("adminEmail").value.trim(),password:$("adminPassword").value});b.disabled=false;if(error){msg(authMsg,error.message,true);return;}await load();});
$("adminRefresh").addEventListener("click",load);$("adminPayoutRefresh").addEventListener("click",loadPayouts);
$("adminOrderRefresh").addEventListener("click",loadOrders);$("adminOrderFilter").addEventListener("change",loadOrders);
$("adminSignOut").addEventListener("click",async()=>{await db.auth.signOut();workspace.hidden=true;login.hidden=false;msg(authMsg,"You have signed out.");});
db.auth.getSession().then(({data})=>{if(data.session)load();});
})();