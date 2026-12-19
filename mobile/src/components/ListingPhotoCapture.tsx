import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { apiRequest } from "../api";
import { colors, radii, spacing } from "../theme";
import { ItemImage } from "./ItemImage";

type Props={accessToken:string;imageUrls:string[];title:string;onChange:(urls:string[])=>void};

/** Listing photo: web camera capture/file, native camera/library. */
export function ListingPhotoCapture({accessToken,imageUrls,title,onChange}:Props){ const imageUrl=imageUrls[0]??"";
 const [busy,setBusy]=useState(false);const [error,setError]=useState("");const [cameraOn,setCameraOn]=useState(false);
 const videoRef=useRef<any>(null);const streamRef=useRef<any>(null);
 const stop=()=>{streamRef.current?.getTracks?.().forEach((t:any)=>t.stop());streamRef.current=null;setCameraOn(false);};
 useEffect(()=>()=>stop(),[]);
 const upload=async(contentType:string,dataBase64:string)=>{
   setBusy(true);setError("");
   try{const r=await apiRequest<{image_url:string}>("/api/shows/listing-image",accessToken,{method:"POST",body:JSON.stringify({content_type:contentType,data_base64:dataBase64})});onChange([...imageUrls,r.image_url].slice(0,8));}
   catch(e){setError(e instanceof Error?e.message:"Photo upload failed");}finally{setBusy(false);}
 };
 const uploadFile=async(file:any)=>{
   if(!file)return;if(file.size>5*1024*1024){setError("Photo must be 5 MB or smaller");return;}
   const reader=new FileReader();reader.onload=()=>void upload(file.type||"image/jpeg",String(reader.result||""));reader.readAsDataURL(file);
 };
 const pickWeb=(capture:boolean)=>{
   const input=document.createElement("input");input.type="file";input.accept="image/png,image/jpeg,image/gif,image/webp";
   if(capture)input.setAttribute("capture","environment");
   input.onchange=()=>void uploadFile(input.files?.[0]);input.click();
 };
 const startCamera=async()=>{
   setError("");
   try{
     if(!window.isSecureContext||!navigator.mediaDevices?.getUserMedia)throw new Error("Camera needs localhost or HTTPS. Use Upload photo instead.");
     const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:"environment"},audio:false});
     streamRef.current=stream;setCameraOn(true);
     setTimeout(()=>{if(videoRef.current){videoRef.current.srcObject=stream;void videoRef.current.play?.();}},50);
   }catch(e){setError(e instanceof Error?e.message:"Camera unavailable. Use Upload photo.");}
 };
 const captureWeb=()=>{
   const v=videoRef.current;if(!v)return;const c=document.createElement("canvas");
   const scale=Math.min(1,1280/Math.max(v.videoWidth||1280,v.videoHeight||1280));
   c.width=Math.round((v.videoWidth||1280)*scale);c.height=Math.round((v.videoHeight||960)*scale);
   c.getContext("2d")?.drawImage(v,0,0,c.width,c.height);stop();
   void upload("image/jpeg",c.toDataURL("image/jpeg",0.85));
 };
 const pickNative=async(camera:boolean)=>{
   setError("");
   try{
     const Picker=require("expo-image-picker");
     const perm=camera?await Picker.requestCameraPermissionsAsync():await Picker.requestMediaLibraryPermissionsAsync();
     if(!perm.granted){setError(camera?"Camera permission denied":"Photo permission denied");return;}
     const result=camera?await Picker.launchCameraAsync({mediaTypes:["images"],quality:0.8,base64:true}):await Picker.launchImageLibraryAsync({mediaTypes:["images"],quality:0.8,base64:true});
     const asset=result.assets?.[0];if(result.canceled||!asset?.base64)return;
     await upload(asset.mimeType||"image/jpeg",asset.base64);
   }catch(e){setError(e instanceof Error?e.message:"Photo picker unavailable");}
 };
 const isWeb=Platform.OS==="web";
 return <View style={styles.box}>
  <Text style={styles.label}>{title}</Text>
  {imageUrls.length?<><ItemImage imageUrl={imageUrl} title={title} height={130}/><Text style={styles.meta}>{imageUrls.length}/8 photos · first photo is cover</Text><View style={styles.row}>{imageUrls.map((u,i)=><View key={u+i} style={{width:64}}><ItemImage imageUrl={u} title={`${title} ${i+1}`} height={52}/><Btn label={i===0?"Cover":"Make cover"} disabled={busy||i===0} onPress={()=>onChange([u,...imageUrls.filter((_,j)=>j!==i)])}/><Btn label="Remove" disabled={busy} onPress={()=>onChange(imageUrls.filter((_,j)=>j!==i))}/></View>)}</View></>:<Text style={styles.meta}>No photo yet — capture up to 8 photos so buyers can see the item and any damage.</Text>}
  {isWeb&&cameraOn?// @ts-ignore web video element
   <video ref={videoRef} autoPlay playsInline muted style={{width:"100%",height:220,objectFit:"cover",borderRadius:12,background:"#000"}}/>:null}
  <View style={styles.row}>
   {isWeb&&cameraOn?<>
     <Btn label="📸 Capture photo" disabled={busy} onPress={captureWeb}/>
     <Btn label="Cancel camera" disabled={busy} onPress={stop}/>
   </>:<>
     <Btn label="📷 Take photo" disabled={busy||!accessToken||imageUrls.length>=8} onPress={()=>isWeb?void startCamera():void pickNative(true)}/>
     <Btn label="Upload photo" disabled={busy||!accessToken||imageUrls.length>=8} onPress={()=>isWeb?pickWeb(false):void pickNative(false)}/>
     {imageUrls.length>=8?<Text style={styles.meta}>8 photo limit reached</Text>:null}
   </>}
  </View>
  {busy?<Text style={styles.meta}>Uploading photo…</Text>:null}
  {error?<Text style={styles.error}>{error}</Text>:null}
 </View>;
}
function Btn({label,onPress,disabled}:{label:string;onPress:()=>void;disabled?:boolean}){
 return <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled} onPress={onPress} style={({pressed})=>[styles.btn,pressed&&{opacity:.75},disabled&&{opacity:.45}]}><Text style={styles.btnText}>{label}</Text></Pressable>;
}
const styles=StyleSheet.create({
 box:{gap:spacing.sm},label:{color:colors.text,fontSize:12,fontWeight:"700"},
 meta:{color:colors.muted,fontSize:11},error:{color:colors.danger??"#c62828",fontSize:11},
 row:{flexDirection:"row",flexWrap:"wrap",gap:spacing.sm},
 btn:{backgroundColor:colors.yellow,borderRadius:radii.pill,paddingHorizontal:12,paddingVertical:8},
 btnText:{color:"#111",fontSize:12,fontWeight:"700"},
});
