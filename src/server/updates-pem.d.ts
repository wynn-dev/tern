// a PEM file imported as text (`with { type: "text" }`), as updates-phone.ts imports the app's certificate
declare module "*.pem" {
  const text: string;
  export default text;
}
