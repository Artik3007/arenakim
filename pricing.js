// Illustrative ticket prices in RUB. Inventory prices can replace this model.
const rubles=new Intl.NumberFormat('ru-RU');
export const money=value=>rubles.format(value)+' ₽';
export function ticketPrice(seat){
  const x=seat.eye[0],z=seat.eye[2];
  // Sideline centre seats command a premium. Row one is closest to the court.
  const alignment=z*z/Math.max(1,x*x+z*z);
  const centre=alignment*alignment*Math.max(0,1-Math.abs(x)/35);
  const proximity=(12-seat.row)/11;
  const courtside=seat.row===1?1500*centre:0;
  return Math.round((1000+2000*proximity+2500*centre+(seat.class==='Club'?1000:0)+courtside)/100)*100;
}
export function priceBand(price){
  if(price>=4200)return {name:'Премиум',color:'#e1bd80'};
  if(price>=2400)return {name:'Комфорт',color:'#b1c77a'};
  return {name:'Стандарт',color:'#c6cabb'};
}
export function sectorPrices(seats){
  const values=seats.map(ticketPrice);
  return {min:Math.min(...values),max:Math.max(...values),average:Math.round(values.reduce((a,b)=>a+b,0)/values.length/100)*100};
}
