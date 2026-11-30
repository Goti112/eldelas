import { mkdtemp } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import yazl from 'yazl';

const PAD = '      ';

const FILES: Record<string, string[]> = {
  'agency.txt': [
    'agency_id,agency_name,agency_url,agency_timezone',
    '1071,Renfe,https://www.renfe.com,Europe/Madrid',
  ],
  'calendar.txt': [
    `service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date${PAD}`,
    `5133L,1,0,0,0,0,0,0,20261130,20261130${PAD}`,
    `1033L,1,0,0,0,0,0,0,20261130,20261130${PAD}`,
  ],
  'routes.txt': [
    `route_id,route_short_name,route_long_name,route_type,route_color,route_text_color${PAD}`,
    `51T0007R2S  ,R2S  ,Garraf-Sant Vicenç de Calders     ,2,4E9A3E,FFFFFF${PAD}`,
    `51T0010R4  ,R4  ,Sant Vicenç de Calders-Manresa     ,2,F7A30E,FFFFFF${PAD}`,
    `10T0001C1  ,C1  ,Principe Pio-Aeropuerto-T4     ,2,75B6E0,FFFFFF${PAD}`,
  ],
  'stops.txt': [
    `stop_id,stop_name,stop_lat,stop_lon,wheelchair_boarding${PAD}`,
    `71801,Barcelona-Sants,41.379,2.140,1${PAD}`,
    `71802,Barcelona-Passeig de Gràcia,41.392,2.165,1${PAD}`,
    `71701,Bellvitge,41.351,2.112,1${PAD}`,
    `78805,Sant Andreu Arenal,41.435,2.190,1${PAD}`,
    `78804,La Sagrera-Meridiana,41.422,2.186,1${PAD}`,
    `78700,Montcada i Reixac,41.484,2.186,1${PAD}`,
    `18000,Madrid-Atocha Cercanías,40.406,-3.690,1${PAD}`,
  ],
  'trips.txt': [
    `route_id,service_id,trip_id,trip_headsign,wheelchair_accessible,block_id,shape_id${PAD}`,
    `51T0007R2S,5133L,5133L28374R2S ,     ,2,5133L28374,51_R2S${PAD}`,
    `51T0010R4,5133L,5133L77550R4 ,     ,2,5133L77550,51_R4${PAD}`,
    `10T0001C1,1033L,1033L19799C1,     ,1,1033L19799,10_C1${PAD}`,
  ],
  'stop_times.txt': [
    `trip_id,arrival_time,departure_time,stop_id,stop_sequence${PAD}`,
    `5133L28374R2S ,08:00:00,08:00:00,71701,001${PAD}`,
    `5133L28374R2S ,08:10:00,08:11:00,71801,002${PAD}`,
    `5133L28374R2S ,08:20:00,08:20:00,71802,003${PAD}`,
    `5133L77550R4 ,23:45:00,23:45:00,78805,001${PAD}`,
    `5133L77550R4 ,23:55:00,23:56:00,78804,002${PAD}`,
    `5133L77550R4 ,24:05:00,24:05:00,78700,003${PAD}`,
    `1033L19799C1,10:00:00,10:00:00,18000,001${PAD}`,
  ],
};

export async function buildGtfsZip(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'eldelas-gtfs-'));
  const path = join(dir, 'gtfs.zip');
  const zip = new yazl.ZipFile();
  for (const [name, lines] of Object.entries(FILES).reverse()) {
    zip.addBuffer(Buffer.from(lines.join('\r\n') + '\r\n'), name);
  }
  zip.end();
  await pipeline(zip.outputStream, createWriteStream(path));
  return path;
}
