import React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {MediaPanels} from '../MediaPanels'
import {historyFor, imageLink, leaderboard, slideIndex, swipeStep} from '../media-model'
import type {Board, Star, Week} from '../types'

const origin = 'https://hockey-life.beerleaguehockey.ca/hockey-life/news/'
const star = (id: string, name = 'Alex Smith'): Star =>
  ({id, name, team:'Club', g:2, a:1, pts:3, artwork:null, goalie:false})
const weeks:Week[] = [
  {label:'Final', day:'2026-12-17', articleId:'final', url:origin+'final', stars:[star('1'),star('2'),star('3','Jamie Doe')]},
  {label:'Semifinal', day:'2026-12-10', articleId:'semi', url:null, stars:[]},
  {label:'Week 9', day:'2026-12-03', articleId:null, url:null, stars:[star('2'),star('1'),star('4','Taylor Lee')]},
]
const data:Board = {
  season:{id:'season',name:'Fall'}, seasons:[], zone:'America/Toronto', games:[], standings:[], players:[],
  stories:[
    {id:'final',title:'Final recap',url:origin+'final',excerpt:null,image:null,published:'2026-12-17T19:00:00Z'},
    {id:'semi',title:'Playoff recap',url:origin+'semi.2026',excerpt:null,image:null,published:'2026-12-10T19:00:00Z'},
  ],
  photos:[{id:'a',url:'https://example.com/a.jpg',alt:'Bench'},{id:'b',url:'https://example.com/b.jpg',alt:'On the ice'}],
  weeks, unavailable:[],
}

test('counts each podium placement by ID and gives equal totals equal competition ranks', () => {
  const rows = leaderboard(weeks)
  expect(rows.map(({id, rank, medals}) => [id, rank, medals])).toEqual([
    ['1',1,[1,1,0]],['2',1,[1,1,0]],['3',3,[0,0,1]],['4',3,[0,0,1]],
  ])
  expect(historyFor(weeks,'3').map(week=>week.label)).toEqual(['Final'])
  expect(historyFor(weeks,'2').map(week=>week.label)).toEqual(['Final','Week 9'])
  expect(historyFor(weeks,null)).toEqual(weeks)
})

test('links published recaps even on weeks without stars and opens selected canonical news edition', () => {
  const awards = renderToStaticMarkup(React.createElement(MediaPanels,{data,view:'stars',index:0}))
  expect(awards.match(/Rank 1, Alex Smith, 2 stars, 1 first, 1 second, 0 third/g)).toHaveLength(2)
  expect(awards).toContain('No published selections')
  expect(awards).toContain('href="'+origin+'final"')
  expect(awards).toContain('href="'+origin+'semi.2026"')
  const news = renderToStaticMarkup(React.createElement(MediaPanels,{data,view:'news',index:1}))
  expect(news).toContain('<h3>Playoff recap</h3>')
  expect(news).toContain('href="'+origin+'semi.2026"')
  expect(news).toContain('Final recap')
})

test('allows public image transformations while rejecting signed and private assets', () => {
  const valid = 'https://example.com/storage/v1/render/image/public/photo.jpg?width=900'
  expect(imageLink(valid)).toBe(valid)
  expect(imageLink('https://example.com/storage/v1/object/sign/media/photo.jpg')).toBeNull()
  expect(imageLink('https://example.com/photo.jpg?X-Amz-Signature=fixture')).toBeNull()
})

test('opens selected image and wraps slides with horizontal swipe gestures', () => {
  const photos = renderToStaticMarkup(React.createElement(MediaPanels,{data,view:'photos',index:1}))
  expect(photos).toContain('alt="On the ice"')
  expect(photos).toContain('2 / 2')
  expect(photos).toContain('Previous photo')
  expect(photos).toContain('Next photo')
  expect(slideIndex(0,-1,2)).toBe(1)
  expect(slideIndex(1,1,2)).toBe(0)
  expect(swipeStep(-60,10)).toBe(1)
  expect(swipeStep(60,10)).toBe(-1)
  expect(swipeStep(15,65)).toBe(0)
})
