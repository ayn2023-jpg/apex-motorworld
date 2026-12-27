// Per room: focal piece, primary seat, entrance piece, rear piece, tabletop.
export const plans=[];
function suite(category,wall,light,rows){
 for(const row of rows.trim().split('\n')){
   const [name,items]=row.split('|'),[focus,seat,front,rear,top]=items.trim().split(' ');
   plans.push({name,category,wall,light,focus,seat,front,rear,top});
 }
}
suite('penthouse','#394554','crystal',`
Skyline penthouse|cinema loungeDesignSofa pottedPlant speaker books
Tribeca penthouse|cinema loungeSofaLong kitchenBar lampRoundFloor radio
Park view penthouse|cinema loungeSofaCorner lampSquareFloor bookcaseOpen plantSmall1
Collector penthouse|cinema loungeDesignSofaCorner speaker bookcaseClosedWide books
Duplex penthouse|cinema loungeChairRelax coatRackStanding kitchenFridgeLarge plantSmall3
Hudson penthouse|cinema loungeSofa kitchenBarEnd pottedPlant speakerSmall
Broadway penthouse|cinema loungeDesignChair speaker speaker radio
Garden penthouse|cinema loungeDesignSofa pottedPlant pottedPlant plantSmall2
Chelsea penthouse|cinema loungeChair bookcaseOpen lampSquareFloor laptop
Art deco penthouse|cinema loungeSofaLong lampRoundFloor coatRack plantSmall3`)
suite('home','#B39A81','pendant',`
Brownstone parlor|cabinetTelevision loungeSofa bookcaseOpen pottedPlant televisionVintage
Railroad apartment|bedSingle chair sideTable kitchenFridge lampRoundTable
Family apartment|bedBunk benchCushion bookcaseOpenLow cabinetBed bear
Garden studio|bedDouble loungeChair pottedPlant coatRack lampSquareTable
Artist loft|tableGlass chairModernFrameCushion bookcaseOpen speaker books
Rent-stabilized flat|kitchenSink chairRounded kitchenStove kitchenFridgeSmall toaster
Student share|deskCorner chairDesk bedBunk bookcaseOpen laptop
Duplex den|cabinetTelevisionDoors loungeSofaCorner speaker bookcaseClosed televisionModern
Senior residence|bedSingle loungeChairRelax cabinetBedDrawer lampRoundFloor radio
Townhouse library|bookcaseClosedWide loungeDesignChair bookcaseOpen lampSquareFloor books`)
suite('hotel','#876E63','sconce',`
Boutique hotel|bedDouble loungeDesignChair cabinetBed coatRackStanding lampRoundTable
Airport hotel|bedSingle chairDesk cabinetBedDrawer kitchenFridgeSmall laptop
Youth hostel|bedBunk bench coatRack bookcaseOpenLow books
Extended stay suite|bedDouble chairRounded kitchenSink kitchenFridge kitchenCoffeeMachine
Bridal suite|bedDouble loungeDesignSofa lampRoundFloor pottedPlant plantSmall1
Capsule lounge|cabinetTelevision benchCushionLow coatRackStanding trashcan televisionModern
Concierge desk|desk chairDesk coatRack pottedPlant computerScreen
Guest laundry|washerDryerStacked benchCushion washer dryer cardboardBoxOpen
Rooftop lounge|kitchenBar loungeSofaLong speaker kitchenFridgeSmall radio
Hotel reading room|tableCoffeeGlass loungeChairRelax bookcaseOpen lampRoundFloor books`)
suite('office','#6C8494','troffer',`
Midtown law office|deskCorner chairDesk bookcaseClosedDoors lampRoundFloor books
Trading floor|trading chairDesk computerScreen bookcaseClosedWide computerScreen
Tech startup|desk chairModernCushion speaker bookcaseOpen laptop
Insurance office|deskCorner chairCushion pottedPlant bookcaseClosed computerScreen
Architecture studio|tableGlass chairDesk bookcaseOpenLow lampSquareFloor lampSquareTable
Corporate lobby|desk benchCushionLow pottedPlant pottedPlant computerScreen
Boardroom|tableCross chairModernFrameCushion speaker cabinetTelevision laptop
Newsroom|trading chairModernCushion trashcan bookcaseOpen radio
Private equity suite|desk loungeDesignChair lampRoundFloor bookcaseClosedWide laptop
Coworking hub|table chairRounded kitchenCoffeeMachine bookcaseOpenLow laptop`)
suite('shop','#99735C','neon',`
Bodega|register stoolBar kitchenFridge bookcaseOpen cardboardBoxOpen
SoHo boutique|tableGlass loungeDesignChair coatRackStanding coatRack plantSmall3
Sneaker store|register benchCushionLow bookcaseOpenLow bookcaseClosedDoors cardboardBoxClosed
Bookshop|bookcaseOpen chairRounded bookcaseOpen bookcaseClosedWide books
Electronics shop|trading stoolBarSquare speaker cabinetTelevision laptop
Souvenir store|register chair bookcaseOpen pottedPlant bear
Record shop|cabinetTelevisionDoors bench speaker speaker radio
Florist|tableRound chair pottedPlant pottedPlant plantSmall1
Toy store|register chairCushion bookcaseOpenLow cardboardBoxOpen bear
Chinatown market|kitchenBar stoolBar bookcaseOpen kitchenFridgeLarge kitchenBlender`)
suite('dining','#974636','pendant',`
Pizza counter|oven benchCushion kitchenFridge kitchenBarEnd toaster
Little Italy trattoria|tableCloth chairRounded kitchenBar pottedPlant plantSmall1
Queens diner|tableCross booth kitchenFridgeSmall kitchenCoffeeMachine radio
Ramen bar|kitchenBar stoolBar kitchenStove kitchenSink kitchenBlender
Dumpling house|tableCrossCloth chair kitchenStoveElectric kitchenFridge plantSmall3
Steakhouse|tableCloth booth coatRackStanding kitchenBar lampRoundTable
Sushi counter|kitchenBarEnd stoolBarSquare kitchenSink kitchenFridgeSmall plantSmall2
Burger grill|oven benchCushionLow kitchenSink kitchenBar radio
Curry house|tableRound chairCushion kitchenStove kitchenCabinet plantSmall1
Seafood restaurant|tableGlass chairModernCushion kitchenFridgeLarge kitchenSink plantSmall2`)
suite('cafe','#927966','lantern',`
Espresso bar|coffee stoolBar kitchenFridgeSmall pottedPlant kitchenCoffeeMachine
Tea salon|tableRound loungeDesignChair bookcaseOpen lampRoundFloor plantSmall3
Bagel shop|register stoolBarSquare kitchenBar kitchenFridge toaster
Bakery|oven chairRounded kitchenCabinet kitchenFridgeSmall kitchenBlender
Juice shop|kitchenBar chair kitchenFridge pottedPlant kitchenBlender
Ice cream parlor|cooler booth kitchenFridgeSmall kitchenCabinet radio
Cat cafe|coffee loungeChair bookcaseOpenLow pottedPlant bear
Breakfast cafe|tableCross chairCushion kitchenStoveElectric kitchenSink toaster
Dessert lounge|tableCoffeeGlass loungeDesignSofa kitchenFridgeLarge lampRoundFloor lampRoundTable
Internet cafe|trading chairDesk kitchenFridgeSmall speaker computerScreen`)
suite('nightlife','#392F50','neon',`
Jazz club|jukebox loungeSofaLong speaker kitchenBar radio
Dance club|trading stoolBar speaker speaker laptop
VIP bottle lounge|kitchenBar booth kitchenFridgeLarge speaker lampRoundTable
Sports bar|cinema stoolBarSquare kitchenBar kitchenFridge radio
Karaoke room|cinema loungeSofaCorner speaker speaker speakerSmall
Pool hall lounge|jukebox benchCushion kitchenBarEnd coatRack radio
Comedy cellar|tableRound chairRounded speaker kitchenBar lampSquareTable
Arcade|arcade stoolBarSquare arcade speaker radio
Cocktail lounge|kitchenBarEnd loungeDesignChair kitchenFridge lampRoundFloor kitchenBlender
Listening bar|jukebox loungeChairRelax bookcaseOpen speaker books`)
suite('service','#67817B','troffer',`
Laundromat|washerDryerStacked bench washer dryer radio
Barbershop|vanity loungeChairRelax bathroomSink coatRackStanding radio
Hair salon|vanity chairDesk bathroomSinkSquare pottedPlant plantSmall2
Tailor|desk chair coatRack coatRackStanding lampSquareTable
Dry cleaner|register stoolBarSquare washerDryerStacked coatRackStanding cardboardBoxClosed
Phone repair|deskCorner chairDesk bookcaseClosedDoors cardboardBoxOpen computerScreen
Postal counter|register benchCushion cardboardBoxClosed bookcaseOpen laptop
Bank branch|atm loungeDesignChair pottedPlant desk computerScreen
Travel agency|desk chairModernCushion coatRack bookcaseOpen laptop
Pet groomer|bathtub bench bathroomCabinet trashcan bear`)
suite('health','#A0B7B4','recessed',`
Neighborhood clinic|bedSingle chairDesk bathroomSink bathroomCabinet computerScreen
Dental office|vanity loungeChairRelax bathroomCabinetDrawer bathroomSinkSquare lampSquareTable
Pharmacy|register benchCushion bookcaseClosedDoors kitchenFridgeSmall computerScreen
Hospital ward|bedSingle chairCushion cabinetBedDrawer bathroomSink lampRoundTable
Physical therapy|benchCushionLow chairModernCushion pottedPlant cabinetBed books
Counseling suite|tableCoffee loungeSofa lampRoundFloor bookcaseOpen plantSmall1
Optician|tableGlass chairDesk bathroomCabinet bookcaseClosed laptop
Veterinary clinic|table chair bathroomSinkSquare bathroomCabinetDrawer bear
Radiology reception|deskCorner benchCushionLow trashcan pottedPlant computerScreen
Wellness spa|bathtub loungeDesignChair showerRound pottedPlant plantSmall3`)
suite('civic','#697988','troffer',`
Police precinct|trading chairDesk bookcaseClosedDoors coatRackStanding radio
Firehouse|cabinetTelevision bench bedBunk kitchenFridge televisionVintage
Subway station|atm bench trashcan benchCushion radio
Ferry terminal|register benchCushionLow trashcan coatRack computerScreen
Public library|bookcaseOpen chairDesk bookcaseOpen bookcaseOpenLow books
Community center|tableCross benchCushion pottedPlant bookcaseOpen radio
City clerk|desk chairRounded bookcaseClosedDoors trashcan computerScreen
Courthouse lobby|deskCorner bench coatRackStanding bookcaseClosedWide books
Transit control|trading chairDesk speaker trashcan computerScreen
Visitor center|register chairModernFrameCushion bookcaseOpenLow pottedPlant books`)
suite('industrial','#706F68','industrial',`
Auto repair garage|workbench stoolBarSquare cardboardBoxClosed bookcaseOpen radio
Warehouse|bookcaseOpen bench cardboardBoxOpen cardboardBoxClosed cardboardBoxClosed
Shipping office|deskCorner chairDesk cardboardBoxClosed trashcan laptop
Electrical shop|workbench chair speaker bookcaseClosed lampSquareTable
Maintenance room|kitchenSink stoolBar bathroomCabinet trashcan cardboardBoxOpen
Machine shop|workbench stoolBar cardboardBoxOpen bookcaseClosedDoors radio
Print shop|trading chair bookcaseClosedWide cardboardBoxClosed computerScreen
Dispatch depot|desk chairDesk speaker cardboardBoxOpen radio
Furniture workshop|workbench bench cabinetBedDrawer bookcaseOpenLow books
Cold storage|cooler stoolBarSquare kitchenFridgeLarge kitchenFridge cardboardBoxClosed`)
suite('culture','#AAA499','gallery',`
Art gallery|gallery benchCushionLow pottedPlant lampSquareFloor books
Photography gallery|gallery loungeDesignChair speaker pottedPlant laptop
Design museum|gallery bench bookcaseOpenLow bookcaseClosedWide lampSquareTable
Recording studio|trading chairDesk speaker speaker computerScreen
Music rehearsal|jukebox chairRounded speaker bookcaseOpen radio
Film screening room|cinema loungeSofaLong speaker speaker laptop
Sculpture studio|tableCross stoolBarSquare bookcaseOpen pottedPlant bear
Theater dressing room|vanity chairCushion coatRackStanding coatRack lampRoundTable
Radio station|deskCorner chairDesk speaker speaker radio
Artist workshop|workbench chairModernCushion lampRoundFloor bookcaseOpen plantSmall3`)
suite('fitness','#516663','recessed',`
Community gym|weights benchCushionLow speaker trashcan radio
Yoga studio|tableCoffeeGlassSquare bench pottedPlant lampRoundFloor plantSmall1
Boxing gym|weights stoolBar speaker bench radio
Sports clubhouse|cinema benchCushion coatRackStanding kitchenFridgeLarge books
Dance studio|vanity benchCushionLow speaker speaker radio
Locker room|bookcaseClosedDoors bench shower coatRackStanding cardboardBoxOpen
Pool changing suite|bathroomSinkSquare benchCushion showerRound bathroomCabinet plantSmall2
Sauna lounge|tableCoffeeSquare loungeChairRelax shower pottedPlant lampRoundTable
Cycling club|weights chairRounded coatRack kitchenFridgeSmall laptop
Fitness reception|register stoolBarSquare pottedPlant speaker computerScreen`)
suite('education','#AF946A','gallery',`
Primary classroom|desk chairRounded bookcaseOpenLow bookcaseOpen bear
Lecture room|trading chairModernFrameCushion speaker bookcaseClosed laptop
Computer lab|trading chairDesk bookcaseOpen trashcan computerScreen
Science classroom|workbench stoolBar bathroomSink bookcaseClosedDoors books
Culinary school|kitchenStoveElectric stoolBarSquare kitchenSink kitchenFridgeLarge kitchenBlender
Dormitory|bedBunk chairDesk desk cabinetBed laptop
Nursery|bedSingle loungeChair bookcaseOpenLow cabinetBedDrawer bear
Study hall|tableCross chairDesk bookcaseOpen lampRoundFloor books
Faculty lounge|coffee loungeSofa kitchenFridgeSmall bookcaseClosedWide kitchenCoffeeMachine
Language school|deskCorner chairModernCushion speaker bookcaseOpen radio`)
export function choose(a,n){
 if(n===1&&a.station)return plans.findIndex(p=>p.name==='Firehouse');
 let seed=n;
 for(const ch of String(a.id))seed=(Math.imul(seed,16777619)^ch.charCodeAt(0))>>>0;
 if(n===a.levels&&n>=6)return seed%10;
 const tag=String(a.amenity||a.shop||a.office||'').toLowerCase();
 const match={cafe:6,restaurant:5,bar:7,bank:8,pharmacy:9,school:14,supermarket:4,hotel:2,police:10,gym:13};
 const core=Math.abs(a.x)<3000&&a.z<3800;
 const pool=n>1?(core?[1,2,3,3,3,9,12,14]:[1,1,1,2,3,9,14]):(core?[2,3,4,4,5,6,7,8,9,10,12,13,14]:[1,4,5,5,6,7,8,9,10,11,11,12,13,14]);
 const cat=n===1?(match[tag]??(a.office?3:undefined)):undefined;
 return (cat??pool[(seed>>>8)%pool.length])*10+seed%10;
}
